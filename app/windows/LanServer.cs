using System;
using System.Collections.Concurrent;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

// One foreground sharing session. Keys, invitation and request IDs expire on Stop.
sealed class LanServer : IDisposable {
    const int Limit = 16 * 1024 * 1024;
    readonly TcpListener listener;
    readonly RSA key;
    readonly X509Certificate2 cert;
    readonly byte[] secret = new byte[16];
    readonly Action<string,string> dispatch;
    readonly ConcurrentDictionary<string,TaskCompletionSource<string>> pending =
        new ConcurrentDictionary<string,TaskCompletionSource<string>>();
    readonly SemaphoreSlim slots = new SemaphoreSlim(3);
    volatile bool stopped;
    public readonly string Invitation;

    static bool Private(IPAddress ip) {
        var b = ip.GetAddressBytes();
        return b.Length == 4 && (b[0] == 10 || (b[0] == 192 && b[1] == 168) ||
            (b[0] == 172 && b[1] >= 16 && b[1] <= 31));
    }

    public LanServer(Action<string,string> onRequest) {
        dispatch = onRequest;
        var address = NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == OperationalStatus.Up &&
                (n.NetworkInterfaceType == NetworkInterfaceType.Wireless80211 ||
                 n.NetworkInterfaceType == NetworkInterfaceType.Ethernet))
            .OrderByDescending(n => n.NetworkInterfaceType == NetworkInterfaceType.Wireless80211)
            .SelectMany(n => n.GetIPProperties().UnicastAddresses)
            .Select(u => u.Address).FirstOrDefault(Private);
        if (address == null) throw new IOException("Connect to a private Wi-Fi or Ethernet network first.");
        key = new RSACng(2048);
        var request = new CertificateRequest("CN=WhyNote", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        var now = DateTimeOffset.UtcNow;
        // Schannel needs a key container for server credentials on .NET Framework.
        using (var temporary = request.CreateSelfSigned(now.AddMinutes(-5), now.AddDays(1)))
            cert = new X509Certificate2(temporary.Export(X509ContentType.Pfx));
        using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(secret);
        byte[] pin;
        using (var sha = SHA256.Create()) pin = sha.ComputeHash(cert.RawData);
        listener = new TcpListener(address, 0);
        listener.Start(4);
        Invitation = listener.LocalEndpoint.ToString() + "/" + Convert.ToBase64String(pin.Concat(secret).ToArray());
        Task.Run((Action)Listen);
    }

    void Listen() {
        try {
            while (!stopped) {
                var client = listener.AcceptTcpClient();
                if (!Private(((IPEndPoint)client.Client.RemoteEndPoint).Address) || !slots.Wait(0)) {
                    client.Close();
                    continue;
                }
                Task.Run(() => {
                    try { using (client) Serve(client); }
                    catch (Exception) { /* Discard failed handshakes and incomplete frames. */ }
                    finally { slots.Release(); }
                });
            }
        } catch (SocketException) { Dispose(); }
          catch (ObjectDisposedException) { }
    }

    static byte[] Read(Stream stream, int length) {
        var data = new byte[length];
        for (int i = 0; i < length;) {
            int n = stream.Read(data, i, length - i);
            if (n == 0) throw new EndOfStreamException();
            i += n;
        }
        return data;
    }
    void Serve(TcpClient client) {
        client.ReceiveTimeout = client.SendTimeout = 10000;
        using (var timeout = new Timer(_ => client.Close(), null, 25000, Timeout.Infinite))
        using (var stream = new SslStream(client.GetStream())) {
            stream.AuthenticateAsServer(cert, false, SslProtocols.Tls12, false);
            var supplied = Read(stream, secret.Length);
            int diff = 0;
            for (int i = 0; i < secret.Length; i++) diff |= supplied[i] ^ secret[i];
            if (diff != 0 || stopped) return;
            int length = IPAddress.NetworkToHostOrder(BitConverter.ToInt32(Read(stream, 4), 0));
            if (length <= 0 || length > Limit) return;
            var text = new UTF8Encoding(false, true).GetString(Read(stream, length));
            var id = Guid.NewGuid().ToString("N");
            var reply = new TaskCompletionSource<string>();
            pending[id] = reply;
            try {
                if (stopped) return;
                dispatch(id, text);
                if (!reply.Task.Wait(12000) || stopped) return;
                var bytes = Encoding.UTF8.GetBytes(reply.Task.Result);
                if (bytes.Length > Limit) bytes = Encoding.UTF8.GetBytes("{\"error\":\"Page too large\"}");
                var header = BitConverter.GetBytes(IPAddress.HostToNetworkOrder(bytes.Length));
                stream.Write(header, 0, 4);
                stream.Write(bytes, 0, bytes.Length);
            } finally { pending.TryRemove(id, out reply); }
        }
    }
    public void Reply(string id, string text) {
        TaskCompletionSource<string> reply;
        if (pending.TryGetValue(id, out reply)) reply.TrySetResult(text);
    }
    public void Dispose() {
        if (stopped) return;
        stopped = true;
        listener.Stop();
        foreach (var reply in pending.Values) reply.TrySetCanceled();
        cert.Dispose();
        key.Dispose();
    }
}
