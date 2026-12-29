using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;

// Only the native host sees credentials. Never accept a download URL or
// executable path from the editor or from release metadata.
sealed class Updates {
    const string Endpoint="https://api.github.com/repos/datmit2007/WhyNote/contents/";
    static readonly string Access=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"WhyNote","updates.dat");
    sealed class Release {
        public int build { get; set; }
        public string version { get; set; }
        public string windows { get; set; }
    }
    Release offered;
    string downloadToken;
    string stage;
    internal static string Prompt(Form owner){
        using(var f=new Form { Text="Connect GitHub", FormBorderStyle=FormBorderStyle.FixedDialog,
            StartPosition=FormStartPosition.CenterParent, ClientSize=new System.Drawing.Size(420,152),
            MinimizeBox=false,MaximizeBox=false,ShowInTaskbar=false }){
            var field=new TextBox { Left=16,Top=64,Width=386,UseSystemPasswordChar=true,MaxLength=255 };
            var ok=new Button { Text="Connect", Left=307,Top=105,Width=95,DialogResult=DialogResult.OK };
            var cancel=new Button { Text="Cancel",Left=205,Top=105,Width=95,DialogResult=DialogResult.Cancel };
            var help=new LinkLabel { Text="Create token",Left=16,Top=110,AutoSize=true };
            help.LinkClicked+=(s,e)=>Process.Start("https://github.com/settings/personal-access-tokens/new");
            f.Controls.AddRange(new Control[]{field,ok,cancel,help,new Label { Left=16,Top=15,Width=388,Height=43,
                Text="Paste a fine-grained token for datmit2007/WhyNote.\nGrant read-only access to Contents." }});
            f.AcceptButton=ok;f.CancelButton=cancel;
            return f.ShowDialog(owner)==DialogResult.OK ? field.Text.Trim() : null;
        }
    }
    static string Token(){
        if(!File.Exists(Access))return null;
        return Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(Access),null,DataProtectionScope.CurrentUser));
    }
    static byte[] Fetch(string file,string token,int limit){
        if(token!=null && !Regex.IsMatch(token,@"\A[A-Za-z0-9_]+\z"))throw new IOException("Check repository access.");
        // Older .NET Framework installs can default to pre-TLS 1.2 protocols.
        ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
        var req=(HttpWebRequest)WebRequest.Create(Endpoint+file+"?ref=desktop-updates");
        req.AllowAutoRedirect=false;req.UserAgent="WhyNote-Desktop";req.Accept="application/vnd.github.raw+json";
        if(token!=null)req.Headers[HttpRequestHeader.Authorization]="Bearer "+token;
        req.Timeout=20000;req.ReadWriteTimeout=20000;
        using(var response=(HttpWebResponse)req.GetResponse())
        using(var stream=response.GetResponseStream())
        using(var output=new MemoryStream()){
            if(response.StatusCode!=HttpStatusCode.OK)throw new IOException("Download unavailable.");
            var buffer=new byte[65536];
            int n;
            while((n=stream.Read(buffer,0,buffer.Length))!=0){
                if(output.Length+n>limit)throw new IOException("Download exceeds limit.");
                output.Write(buffer,0,n);
            }
            return output.ToArray();
        }
    }
    internal object Check(string input){
        offered=null;
        downloadToken=null;
        string token=input;
        byte[] data;
        try {data=Fetch("latest.json",token,8192);}
        catch(WebException e){
            using(var response=e.Response as HttpWebResponse){
                if(input!=null || response==null || response.StatusCode!=HttpStatusCode.NotFound)throw;
            }
            token=Token();
            if(token==null)return new {connected=false};
            data=Fetch("latest.json",token,8192);
        }
        var v=Library.Json().Deserialize<Release>(Encoding.UTF8.GetString(data));
        if(v==null || !Regex.IsMatch(v.version??"", @"^\d+\.\d+(\.\d+)?$") || !Regex.IsMatch(v.windows??"", "^[a-f0-9]{64}$"))
            throw new IOException("Invalid update metadata.");
        if(input!=null){
            Directory.CreateDirectory(Path.GetDirectoryName(Access));
            File.WriteAllBytes(Access,ProtectedData.Protect(Encoding.UTF8.GetBytes(input),null,DataProtectionScope.CurrentUser));
        }
        offered=v.build>FileVersionInfo.GetVersionInfo(Application.ExecutablePath).FilePrivatePart?v:null;
        downloadToken=token;
        return new {connected=true,available=offered!=null,version=v.version,build=v.build};
    }
    internal static void Unpack(byte[] data,string digest,string root){
        using(var sha=SHA256.Create())
            if(BitConverter.ToString(sha.ComputeHash(data)).Replace("-","").ToLowerInvariant()!=digest)
                throw new IOException("Download verification failed.");
        using(var zip=new ZipArchive(new MemoryStream(data),ZipArchiveMode.Read)){
            long length=0;
            foreach(var e in zip.Entries){
                if(!Regex.IsMatch(e.FullName,@"\AWhyNote-[0-9.]+/(WhyNote\.exe|app/(ui|lib)/[A-Za-z0-9_-][A-Za-z0-9_.-]*)\z") ||
                    (length+=e.Length)>67108864)throw new IOException("Invalid update package.");
                string file=Path.Combine(root,e.FullName.Substring(e.FullName.IndexOf('/')+1));
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                using(var input=e.Open())
                using(var output=File.Open(file,FileMode.CreateNew))input.CopyTo(output);
            }
        }
        foreach(var item in new[]{"WhyNote.exe","app/ui/main.js","app/ui/index.html","app/lib/WebView2Loader.dll"})
            if(!File.Exists(Path.Combine(root,item)))throw new IOException("Incomplete update.");
    }
    internal void Download(){
        var v=offered;
        if(v==null)throw new IOException("Check again.");
        var data=Fetch("windows.zip",downloadToken,33554432);
        var dir=Path.Combine(Program.Home,".WhyNote-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try{
            Unpack(data,v.windows,Path.Combine(dir,"new"));
            var exe=Path.Combine(dir,"new","WhyNote.exe");
            if(FileVersionInfo.GetVersionInfo(exe).FilePrivatePart!=v.build)throw new IOException("Unexpected build.");
            File.Copy(Application.ExecutablePath,Path.Combine(dir,"Installer.exe"));
            stage=dir;
        }catch{Directory.Delete(dir,true);throw;}
    }
    internal void Install(){
        if(stage==null)throw new IOException("Check again.");
        Process.Start(new ProcessStartInfo(Path.Combine(stage,"Installer.exe"),"--finish-update "+Process.GetCurrentProcess().Id){
            WorkingDirectory=stage,UseShellExecute=false});
    }
    internal static void Finish(string pid){
        string dir=Program.Home.TrimEnd(Path.DirectorySeparatorChar);
        if(!Regex.IsMatch(Path.GetFileName(dir),@"^\.WhyNote-[a-f0-9]{32}$") || Path.GetFileName(Application.ExecutablePath)!="Installer.exe")return;
        var home=Path.GetDirectoryName(dir);
        try{
            try{using(var previous=Process.GetProcessById(int.Parse(pid)))if(!previous.WaitForExit(30000))throw new IOException("Close WhyNote and retry.");}
            catch(ArgumentException){}
            Swap(home,dir,()=>Process.Start(Path.Combine(home,"WhyNote.exe")));
        }catch(Exception e){MessageBox.Show(e.Message+"\nBackup location: "+dir,"WhyNote update");}
    }
    internal static void Swap(string home,string dir,Action launch){
        var rollback=new Stack<Action>();
        try{
            foreach(var name in new[]{"app/ui","app/lib","WhyNote.exe"}){
                string path=Path.Combine(home,name), old=Path.Combine(dir,"previous",name), next=Path.Combine(dir,"new",name);
                Directory.CreateDirectory(Path.GetDirectoryName(old));
                Action<string,string> move=name=="WhyNote.exe"?(Action<string,string>)File.Move:Directory.Move;
                move(path,old);
                rollback.Push(()=>move(old,path));
                move(next,path);
                rollback.Push(()=>move(path,next));
            }
            launch();
        }catch{
            while(rollback.Count>0)rollback.Pop()();
            throw;
        }
    }
}
