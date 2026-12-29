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

// Independent listeners for each paired device. Keep credentials out of Notes and the WebView preferences.
sealed class LanServer : IDisposable {
    const int Limit = 16 * 1024 * 1024;
    readonly TcpListener listener;
    static string PairFile(int slot) {
        return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app", slot == 1 ? "paired-2.dat" : "paired.dat");
    }
    public static void Forget(int slot = 0) { File.Delete(PairFile(slot)); }
    public bool Available {
        get { return !stopped && Addresses().Contains(((IPEndPoint)listener.LocalEndpoint).Address); }
    }
    readonly X509Certificate2 cert;
    readonly byte[] secret = new byte[16];
    readonly Action<string,string> dispatch;
    readonly ConcurrentDictionary<string,TaskCompletionSource<string>> pending =
        new ConcurrentDictionary<string,TaskCompletionSource<string>>();
    readonly SemaphoreSlim slots = new SemaphoreSlim(5);
    volatile bool stopped;
    public readonly string Invitation;

    static bool Private(IPAddress ip) {
        var b = ip.GetAddressBytes();
        return b.Length == 4 && (b[0] == 10 || (b[0] == 192 && b[1] == 168) ||
            (b[0] == 172 && b[1] >= 16 && b[1] <= 31));
    }

    static IPAddress[] Addresses() {
        return NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == OperationalStatus.Up &&
                (n.NetworkInterfaceType == NetworkInterfaceType.Wireless80211 ||
                 n.NetworkInterfaceType == NetworkInterfaceType.Ethernet))
            .OrderByDescending(n => n.NetworkInterfaceType == NetworkInterfaceType.Wireless80211)
            .SelectMany(n => n.GetIPProperties().UnicastAddresses)
            .Select(u => u.Address).Where(Private).ToArray();
    }

    public LanServer(Action<string,string> onRequest, bool restore, string reverse, int slot = 0) {
        var DeviceFile = PairFile(slot);
        dispatch = onRequest;
        var address = Addresses().FirstOrDefault();
        if (address == null) throw new IOException("Connect to private Wi-Fi or Ethernet first.");
        int port = 0;
        if (restore) {
            if (!File.Exists(DeviceFile)) throw new IOException("Pair this Windows installation again.");
            var bytes = ProtectedData.Unprotect(File.ReadAllBytes(DeviceFile), null, DataProtectionScope.CurrentUser);
            using (var input = new BinaryReader(new MemoryStream(bytes))) {
                port = input.ReadInt32();
                secret = input.ReadBytes(16);
                cert = new X509Certificate2(input.ReadBytes(bytes.Length - 20));
            }
        } else {
            using (var key = new RSACng(2048)) {
                var request = new CertificateRequest("CN=WhyNote", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
                var now = DateTimeOffset.UtcNow;
                using (var temporary = request.CreateSelfSigned(now.AddMinutes(-5), now.AddYears(5))) {
                    var pfx = temporary.Export(X509ContentType.Pfx);
                    cert = new X509Certificate2(pfx);
                    if (reverse == null) {
                        using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(secret);
                    } else {
                        secret = Convert.FromBase64String(reverse.Substring(reverse.IndexOf('/')+1));
                        if (secret.Length != 16) throw new IOException("Invalid invitation.");
                    }
                    var data = BitConverter.GetBytes(0).Concat(secret).Concat(pfx).ToArray();
                    // Persist the port only after the listener has successfully bound.
                    SaveCredentials = n => {
                        Array.Copy(BitConverter.GetBytes(n), data, 4);
                        File.WriteAllBytes(DeviceFile, ProtectedData.Protect(data, null, DataProtectionScope.CurrentUser));
                    };
                }
            }
        }
        byte[] pin;
        using (var sha = SHA256.Create()) pin = sha.ComputeHash(cert.RawData);
        listener = new TcpListener(address, port);
        try {
            listener.Start(4);
            var end = (IPEndPoint)listener.LocalEndpoint;
            if (SaveCredentials != null) { SaveCredentials(end.Port); SaveCredentials = null; }
            Invitation = end.ToString() + "/" + Convert.ToBase64String(pin.Concat(secret).ToArray());
            if (reverse != null) RespondToTablet(reverse, end, pin);
            Task.Run((Action)Listen);
        } catch { Dispose(); throw; }
    }
    Action<int> SaveCredentials;

    // Only public endpoint and certificate pin cross the invitation channel.
    // Both sides already have the one-time QR secret.
    void RespondToTablet(string code, IPEndPoint end, byte[] pin) {
        string[] endpoint = code.Split('/')[0].Split(':');
        IPAddress address;
        int port;
        if (endpoint.Length != 2 || !IPAddress.TryParse(endpoint[0],out address) || !Private(address)
            || !int.TryParse(endpoint[1],out port) || port < 1024 || port > 65535)
            throw new IOException("Check the invitation on iPad.");
        using (var client = new TcpClient()) {
            if (!client.ConnectAsync(address,port).Wait(4500)) throw new IOException("iPad did not respond.");
            byte[] message = end.Address.GetAddressBytes().Concat(BitConverter.GetBytes(IPAddress.HostToNetworkOrder((short)end.Port))).Concat(pin).ToArray();
            using (var mac = new HMACSHA256(secret)) {
                byte[] packet = message.Concat(mac.ComputeHash(message)).ToArray();
                client.GetStream().Write(packet,0,packet.Length);
            }
        }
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
            client.NoDelay = true;
            while (!stopped) {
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
                    if (!reply.Task.Result.StartsWith("{\"ink\":true", StringComparison.Ordinal)) return;
                    timeout.Change(25000, Timeout.Infinite);
                } finally { pending.TryRemove(id, out reply); }
            }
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

    }
}
