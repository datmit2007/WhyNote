// Run only from the isolated directory created by native.cjs. Never show the form.
using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using System.Threading.Tasks;

class WindowChecks : Window {
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int index);
    protected override void SetVisibleCore(bool value) {
        if(value) throw new InvalidOperationException("Test windows must stay hidden.");
        base.SetVisibleCore(false);
    }
    static void Check(bool passed,string label) {
        if(!passed) throw new Exception("Failed: "+label);
    }
    void TestFrame() {
        const int style=0x00CF0000;
        Check((GetWindowLong(Handle,-16)&style)==style, "native resize and maximize styles");
        Rectangle area=Screen.FromHandle(Handle).WorkingArea;
        IntPtr data=Marshal.AllocHGlobal(40);
        try {
            for(int i=0;i<40;i+=4)Marshal.WriteInt32(data,i,0);
            var m=Message.Create(Handle,0x24,IntPtr.Zero,data);
            WndProc(ref m);
            Check(Marshal.ReadInt32(data,8)==area.Width&&Marshal.ReadInt32(data,12)==area.Height,"maximize work area");
        } finally {Marshal.FreeHGlobal(data);}
        var testScreen=new Rectangle(-1920,-100,1920,1080);
        Check(Insets(new Rectangle(-1930,-110,1940,1100),testScreen,true)==new Padding(10),"DPI border overhang");
        Check(Insets(testScreen,testScreen,true)==Padding.Empty,"flush maximized edge");
        Check(Insets(testScreen,testScreen,false)==Padding.Empty,"restored edge");
        Check(Insets(new Rectangle(-1928,-109,1938,1100),testScreen,true)==new Padding(8,9,10,11),"asymmetric border");
        Check(AtTop(new Point(-1300,-100),testScreen),"upper edge");
        Check(!AtTop(new Point(-1300,120),testScreen),"interior");
        Check(!AtTop(new Point(60,-100),testScreen),"other monitor");
    }
    async Task TestBrowser() {
        string page=Path.Combine(Program.Home,@"Notes\Notebook\Scratchpad.wnote");
        OpenRequest(page);
        var core=await InitializeBrowser(Path.Combine(Program.Home,"profile"));
        Check(core.Settings.IsNonClientRegionSupportEnabled,"WebView2 frame setting");
        for(int i=0;i<100;i++){
            if(await core.ExecuteScriptAsync("Boolean(document.querySelector('#canvas[width]'))")=="true")break;
            await Task.Delay(100);
        }
        Check(await core.ExecuteScriptAsync("Boolean(document.querySelector('#canvas[width]'))")=="true","loaded native app");
        string js="['drag','plus','max','close','top','tabs','railTop','collapse'].map(id=>getComputedStyle(document.getElementById(id)).webkitAppRegion)";
        var areas=await core.ExecuteScriptAsync(js);
        Console.WriteLine("App regions: "+areas);
        Check(areas=="[\"drag\",\"no-drag\",\"no-drag\",\"no-drag\",\"drag\",\"no-drag\",\"drag\",\"no-drag\"]","caption hit regions");
        Check(await core.ExecuteScriptAsync("['viewport','canvas','tree'].every(id=>getComputedStyle(document.getElementById(id)).webkitAppRegion!=='drag')")=="true","writing and sidebar must receive mouse input");
        await WaitForPage(core,"Scratchpad");
        string copy=Path.Combine(Program.Home,@"Notes\Notebook\Bài 2.wnote");
        File.Copy(page,copy);
        Check(Forward(Handle,copy),"send to existing window");
        await WaitForPage(core,"Bài 2");
        string external=Path.Combine(Program.Home,"Test file.wnote");
        File.Copy(page,external);
        Check(Forward(Handle,external),"external request");
        for(int i=0;i<60;i++){
            if(await core.ExecuteScriptAsync("document.querySelector('#dialog').open")=="true")break;
            await Task.Delay(80);
        }
        Check(await core.ExecuteScriptAsync("document.querySelector('#dialog').innerText.includes('Import a copy')")=="true","external import");
        Check(!Visible,"hidden app");
        Console.WriteLine("PASS: startup path, existing instance and external .wnote.");
        Console.WriteLine("PASS: native window style, work area, monitor edges, WebView2 startup and caption.");
    }
    async Task WaitForPage(Microsoft.Web.WebView2.Core.CoreWebView2 core,string name){
        for(int i=0;i<60;i++){
            if(await core.ExecuteScriptAsync("document.querySelector('#pageTitle').textContent==='"+name+"'")=="true")return;
            await Task.Delay(80);
        }
        throw new Exception("Page not opened: "+name);
    }
    [STAThread] static int Main(){
        if(!File.Exists(Path.Combine(Program.Home,"test-only")))return 2;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        int code=1;
        using(var form=new WindowChecks()){
            form.TestFrame();
            form.BeginInvoke(new Action(async ()=>{
                try {await form.TestBrowser();code=0;}
                catch(Exception e){Console.Error.WriteLine(e);}
                finally {Application.ExitThread();}
            }));
            Application.Run();
        }
        return code;
    }
}
