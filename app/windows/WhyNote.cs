using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Map = System.Collections.Generic.Dictionary<string,object>;

[assembly: AssemblyTitle("WhyNote")]
[assembly: AssemblyProduct("WhyNote")]
[assembly: AssemblyVersion("1.4.3.0")]
[assembly: AssemblyFileVersion("1.4.3.25")]
[assembly: AssemblyInformationalVersion("1.4.3")]

static class Program {
    public static readonly string Home=AppDomain.CurrentDomain.BaseDirectory;
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern bool SetDllDirectory(string path);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [STAThread] static void Main(string[] args){
        if(args.Length==2 && args[0]=="--finish-update"){Updates.Finish(args[1]);return;}
        string file=args.Length==1?Path.GetFullPath(args[0]):null;
        Directory.SetCurrentDirectory(Home);
        var lib=Path.Combine(Home,"app","lib");
        SetDllDirectory(lib);
        AppDomain.CurrentDomain.AssemblyResolve+=(s,e)=>{
            string name=new AssemblyName(e.Name).Name;
            return name.StartsWith("Microsoft.Web.WebView2.")?Assembly.LoadFrom(Path.Combine(lib,name+".dll")):null;
        };
        bool first;
        using(var mutex=new Mutex(true,@"Local\WhyNote-"+Home.GetHashCode(),out first)){
            if(!first){Window.ActivateOther(file);return;}
            SetProcessDpiAwarenessContext(new IntPtr(-4));
            Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
            try{var window=new Window();window.OpenRequest(file);Application.Run(window);}catch(Exception e){MessageBox.Show(e.Message,"WhyNote");}
        }
    }
}
class Window:Form {
    readonly Library library=new Library(Program.Home);
    readonly SemaphoreSlim queue=new SemaphoreSlim(1,1);
    readonly LanServer[] sharing = new LanServer[2];
    readonly Updates updates=new Updates();
    WebView2 web;
    CoreWebView2 core;
    bool ready,exiting,closing;
    const string Origin="https://whynote.invalid/index.html";
    // Keep the native resize/maximize styles used by Windows Snap. Only the frame is drawn by us.
    const int WM_NCCALCSIZE=0x83, WM_GETMINMAXINFO=0x24, WM_NCHITTEST=0x84;
    const int WM_ENTERSIZEMOVE=0x231, WM_MOVING=0x216, WM_EXITSIZEMOVE=0x232;
    bool moving;
    [StructLayout(LayoutKind.Sequential)]
    struct Limits { public Point Reserved, MaxSize, MaxPosition, MinTrack, MaxTrack; }
    protected override CreateParams CreateParams {
        get {
            var cp=base.CreateParams;
            const int WS_OVERLAPPEDWINDOW=0x00CF0000;
            cp.Style|=WS_OVERLAPPEDWINDOW;
            return cp;
        }
    }
    internal static bool AtTop(Point p,Rectangle work) {
        return p.X>=work.Left && p.X<work.Right && p.Y<=work.Top+5 && p.Y>=work.Top-5;
    }
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd,int cmd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    const int CopyMessage=0x004A;
    [StructLayout(LayoutKind.Sequential)]
    struct CopyData { public IntPtr tag; public int size; public IntPtr text; }
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    static extern IntPtr SendMessageTimeout(IntPtr hwnd,int msg,IntPtr sender,ref CopyData data,uint flags,uint timeout,out IntPtr result);
    internal static bool Forward(IntPtr hwnd,string file){
        var data=new CopyData{tag=new IntPtr(0x574E),size=(file.Length+1)*2,text=Marshal.StringToHGlobalUni(file)};
        try{
            IntPtr result;
            return SendMessageTimeout(hwnd,CopyMessage,IntPtr.Zero,ref data,2,4000,out result)!=IntPtr.Zero && result!=IntPtr.Zero;
        }finally{Marshal.FreeHGlobal(data.text);}
    }
    public static void ActivateOther(string file){
        for(int i=0;i<50;i++){
            foreach(var other in Process.GetProcessesByName("WhyNote"))using(other){
                try{
                    var h=other.MainWindowHandle;
                    if(h==IntPtr.Zero||!String.Equals(other.MainModule.FileName,Application.ExecutablePath,StringComparison.OrdinalIgnoreCase))continue;
                    if(IsIconic(h))ShowWindow(h,9);
                    SetForegroundWindow(h);
                    if(file!=null&&!Forward(h,file))MessageBox.Show("Could not open this page. Please try again.","WhyNote");
                    return;
                }catch(InvalidOperationException){}catch(System.ComponentModel.Win32Exception){}
            }
            Thread.Sleep(80);
        }
        if(file!=null)MessageBox.Show("WhyNote is still starting. Please try again.","WhyNote");
    }
    readonly System.Collections.Generic.Queue<string> requests=new System.Collections.Generic.Queue<string>();
    internal void OpenRequest(string file){
        if(file==null||!file.EndsWith(".wnote",StringComparison.OrdinalIgnoreCase))return;
        requests.Enqueue(file);
        if(ready)SignalOpen();
    }
    void SignalOpen(){core.PostWebMessageAsJson("{\"event\":\"openPage\"}");}
    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd,int attribute,ref int value,int size);
    protected override void OnHandleCreated(EventArgs e){
        base.OnHandleCreated(e);
        int none=-2; // DWMWA_COLOR_NONE. Older Windows versions ignore this attribute.
        DwmSetWindowAttribute(Handle,34,ref none,sizeof(int));
    }
    // Let the WebView paint all the way to the edge while retaining resize handles.
    sealed class ResizeEdge:Control {
        [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hwnd,int msg,IntPtr w,IntPtr l);
        protected override CreateParams CreateParams {
            get {var p=base.CreateParams;p.ExStyle|=0x20;return p;}
        }
        protected override void OnPaintBackground(PaintEventArgs e){}
        protected override void OnPaint(PaintEventArgs e){}
        protected override void WndProc(ref Message m){
            if(m.Msg==WM_NCHITTEST && Parent!=null){
                m.Result=SendMessage(Parent.Handle,m.Msg,m.WParam,m.LParam);return;
            }
            if(m.Msg==0xA1 && Parent!=null){
                SendMessage(Parent.Handle,m.Msg,m.WParam,m.LParam);return;
            }
            base.WndProc(ref m);
        }
    }
    readonly ResizeEdge edge=new ResizeEdge{TabStop=false,Visible=false};
    // A borderless maximized frame can extend past the monitor work area by the
    // invisible resize border. Inset the WebView by the actual overhang, per edge.
    internal static Padding Insets(Rectangle client,Rectangle work,bool maximized){
        if(!maximized)return Padding.Empty;
        return new Padding(Math.Max(0,work.Left-client.Left),
            Math.Max(0,work.Top-client.Top),
            Math.Max(0,client.Right-work.Right),
            Math.Max(0,client.Bottom-work.Bottom));
    }
    void FitFrame(object sender,EventArgs e){
        if(!IsHandleCreated||WindowState==FormWindowState.Minimized||ClientSize.IsEmpty)return;
        var client=RectangleToScreen(ClientRectangle);
        var work=Screen.FromRectangle(client).WorkingArea;
        bool maximized=WindowState==FormWindowState.Maximized;
        Padding=Insets(client,work,maximized);
        edge.Visible=!maximized;
        if(!maximized && edge.Size!=ClientSize){
            edge.Bounds=ClientRectangle;
            var region=new Region(ClientRectangle);
            region.Exclude(Rectangle.Inflate(ClientRectangle,-6,-6));
            edge.Region=region;
        }
    }
    public Window(){
        Text="WhyNote";Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor=Color.FromArgb(27,27,27);FormBorderStyle=FormBorderStyle.None;
        MinimumSize=new Size(820,540);StartPosition=FormStartPosition.CenterScreen;
        Size=new Size(1440,930);
        web=new WebView2{Dock=DockStyle.Fill,DefaultBackgroundColor=BackColor};
        Controls.Add(web);Controls.Add(edge);edge.BringToFront();
        WindowState=FormWindowState.Maximized;
        Shown+=FitFrame;Resize+=FitFrame;LocationChanged+=FitFrame;
        Shown+=Init;
        FormClosed+=(s,e)=>{foreach(var listener in sharing)if(listener!=null)listener.Dispose();};
        FormClosing+=(s,e)=>{
            if(!ready||exiting||e.CloseReason==CloseReason.WindowsShutDown)return;
            e.Cancel=true;if(!closing){closing=true;core.PostWebMessageAsJson("{\"event\":\"flush\"}");}
        };
    }
    protected override void WndProc(ref Message m){
        if(m.Msg==CopyMessage && m.LParam!=IntPtr.Zero){
            var data=(CopyData)Marshal.PtrToStructure(m.LParam,typeof(CopyData));
            if(!closing && data.tag==new IntPtr(0x574E) && data.size>=4 && data.size<=65536 && data.size%2==0 && data.text!=IntPtr.Zero){
                string file=Marshal.PtrToStringUni(data.text,data.size/2-1);
                BeginInvoke(new Action(()=>OpenRequest(file)));
                m.Result=new IntPtr(1);
            }
            return;
        }
        if(m.Msg==WM_NCCALCSIZE){
            m.Result=IntPtr.Zero;
            return;
        }
        base.WndProc(ref m);
        if(m.Msg==WM_GETMINMAXINFO && m.LParam!=IntPtr.Zero){
            var screen=Screen.FromHandle(m.HWnd);
            var work=screen.WorkingArea;
            var limits=(Limits)Marshal.PtrToStructure(m.LParam,typeof(Limits));
            limits.MaxPosition=new Point(work.Left-screen.Bounds.Left,work.Top-screen.Bounds.Top);
            limits.MaxSize=new Point(work.Width,work.Height);
            Marshal.StructureToPtr(limits,m.LParam,false);
        }
        if(m.Msg==WM_ENTERSIZEMOVE)moving=false;
        if(m.Msg==WM_MOVING)moving=true;
        if(m.Msg==WM_EXITSIZEMOVE && moving){
            moving=false;
            var pt=Cursor.Position;
            if(WindowState==FormWindowState.Normal && AtTop(pt,Screen.FromPoint(pt).WorkingArea))
                BeginInvoke(new Action(()=>{if(WindowState==FormWindowState.Normal)WindowState=FormWindowState.Maximized;}));
        }
        if(m.Msg==WM_NCHITTEST && WindowState==FormWindowState.Normal){
            Point p=PointToClient(Cursor.Position);
            int x=p.X<6?-1:p.X>=Width-6?1:0,y=p.Y<6?-1:p.Y>=Height-6?1:0;
            if(x!=0||y!=0)m.Result=(IntPtr)(y<0?(x<0?13:x>0?14:12):y>0?(x<0?16:x>0?17:15):x<0?10:11);
        }
    }
    async void Init(object sender,EventArgs args){
        try{
            string profile=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"WhyNote","WebView");
            await InitializeBrowser(profile);
            web.Focus();
        }catch(Exception e){MessageBox.Show("Could not start WebView2.\n"+e.Message,"WhyNote");Close();}
    }
    internal async Task<CoreWebView2> InitializeBrowser(string profile) {
        var opts=new CoreWebView2EnvironmentOptions();
        var env=await CoreWebView2Environment.CreateAsync(null,profile,opts);
        await web.EnsureCoreWebView2Async(env);
        core=web.CoreWebView2;
        core.Settings.IsNonClientRegionSupportEnabled=true;
        core.Settings.AreDefaultContextMenusEnabled=false;
        core.Settings.AreBrowserAcceleratorKeysEnabled=false;core.Settings.IsZoomControlEnabled=false;
        core.Settings.IsStatusBarEnabled=false;core.Settings.IsPinchZoomEnabled=false;
        core.Settings.AreDevToolsEnabled=false;core.Settings.IsBuiltInErrorPageEnabled=false;
        core.SetVirtualHostNameToFolderMapping("whynote.invalid",Path.Combine(Program.Home,"app","ui"),CoreWebView2HostResourceAccessKind.Deny);
        core.NavigationStarting+=(s,e)=>{if(ready||e.Uri!=Origin)e.Cancel=true;};
        core.NewWindowRequested+=(s,e)=>e.Handled=true;
        core.PermissionRequested+=(s,e)=>e.State=CoreWebView2PermissionState.Deny;
        core.WebMessageReceived+=Receive;
        core.ProcessFailed+=(s,e)=>{if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited)ready=false;};
        core.Navigate(Origin);
        return core;
    }
    async Task<object> Print(Map m){
        var path=library.PdfName((string)m["name"]);
        var s=core.Environment.CreatePrintSettings();
        s.ShouldPrintBackgrounds=true;s.ShouldPrintHeaderAndFooter=false;
        s.MarginTop=s.MarginRight=s.MarginBottom=s.MarginLeft=0;
        s.PageWidth=Convert.ToDouble(m["w"])/25.4;s.PageHeight=Convert.ToDouble(m["h"])/25.4;
        string temp=Path.Combine(library.Exports,"."+Guid.NewGuid().ToString("N")+".pdf");
        try{
            if(!await core.PrintToPdfAsync(temp,s))throw new IOException("Could not export the PDF.");
            File.Move(temp,path);
        }finally{if(File.Exists(temp))File.Delete(temp);}
        return Path.GetFileName(path);
    }
    async void Receive(object sender,CoreWebView2WebMessageReceivedEventArgs e){
        if(e.Source!=Origin||core.Source!=Origin)return;
        string raw=e.WebMessageAsJson;
        // Keep file requests in arrival order. A slow update check must
        // never hold the notebook lock or delay a live Wi-Fi reply.
        bool locked=!raw.StartsWith("{\"op\":\"update",StringComparison.Ordinal);
        if(locked)await queue.WaitAsync();
        object id=null;
        try{
            var m=await Task.Run(()=>Library.Json().Deserialize<Map>(raw));
            string op=(string)m["op"];id=m["seq"];object result=null;
            int slot=m.ContainsKey("slot") && Convert.ToInt32(m["slot"])==1 ? 1 : 0;
            if(!locked&&!op.StartsWith("update",StringComparison.Ordinal)){
                await queue.WaitAsync();
                locked=true;
            }
            switch(op){
                case "updateConnect":
                case "updateCheck":
                    string input=op=="updateConnect"?Updates.Prompt(this):null;
                    result=await Task.Run(()=>updates.Check(input));
                    break;
                case "updateDownload":await Task.Run(()=>updates.Download());break;
                case "updateInstall":
                    if(!locked)await queue.WaitAsync();
                    locked=true;
                    updates.Install();
                    exiting=true; Close(); return;
                case "ready":ready=true;foreach(var request in requests)SignalOpen();break;
                case "openPage":
                    string file=requests.Dequeue();
                    result=await Task.Run(()=>library.OpenFile(file));break;
                case "frame":
                    string color=(string)m["color"];
                    if(System.Text.RegularExpressions.Regex.IsMatch(color,@"^#[0-9a-fA-F]{6}$"))
                        BackColor=web.DefaultBackgroundColor=ColorTranslator.FromHtml(color);
                    break;
                case "min":WindowState=FormWindowState.Minimized;break;
                case "max":
                    WindowState=WindowState==FormWindowState.Normal?FormWindowState.Maximized:FormWindowState.Normal;
                    break;
                case "close":Close();break;
                case "exit":exiting=true;Close();return;
                case "stay":closing=false;break;
                case "recycle": Process.Start("explorer.exe","shell:RecycleBinFolder");break;
                case "notes":case "exports":
                    Process.Start("explorer.exe","\""+(op=="notes"?library.Notes:library.Exports)+"\"");break;
                case "lanName":result=Environment.MachineName;break;
                case "lanForget":
                    if(sharing[slot]!=null)sharing[slot].Dispose();
                    sharing[slot]=null;
                    LanServer.Forget(slot);
                    break;
                case "lanStart":
                    bool restore=m.ContainsKey("restore") && (bool)m["restore"];
                    if(restore && sharing[slot]!=null && sharing[slot].Available){result=sharing[slot].Invitation;break;}
                    if(sharing[slot]!=null)sharing[slot].Dispose();
                    LanServer server=null;
                    server=await Task.Run(()=>new LanServer((request,text)=>{
                        BeginInvoke((Action)(()=>{
                            if(!exiting && server==sharing[slot])
                                core.PostWebMessageAsJson(Library.Json().Serialize(new { @event="lan",request,text,slot }));
                        }));
                    },restore,m.ContainsKey("reverse")?(string)m["reverse"]:null,slot));
                    sharing[slot]=server;
                    result=server.Invitation;
                    break;
                case "lanReply":
                    if(sharing[slot]!=null)sharing[slot].Reply((string)m["request"],(string)m["text"]);
                    break;
                case "lanStop":
                    if(sharing[slot]!=null)sharing[slot].Dispose();
                    sharing[slot]=null;
                    break;
                case "pdf":result=await Print(m);break;
                default:result=await Task.Run(()=>library.Run(op,m));break;
            }
            var reply=await Task.Run(()=>Library.Json().Serialize(new {seq=id,result}));
            if(!exiting)core.PostWebMessageAsJson(reply);
        }catch(Exception err){if(!exiting)core.PostWebMessageAsJson(Library.Json().Serialize(new {seq=id,error=err.Message}));}
        finally{if(locked)queue.Release();}
    }
}
