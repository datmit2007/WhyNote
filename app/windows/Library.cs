using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Text.RegularExpressions;
using System.Linq;
using System.Web.Script.Serialization;
using Microsoft.VisualBasic.FileIO;

using Map = System.Collections.Generic.Dictionary<string, object>;

// A .wnote is a portable ZIP. Never extract untrusted paths to disk.
class Library {
    readonly Dictionary<string,Tuple<long,long>> createdDates=new Dictionary<string,Tuple<long,long>>();
    public readonly string Notes, Exports;
    readonly string root;
    readonly Dictionary<string,long> versions = new Dictionary<string,long>(StringComparer.OrdinalIgnoreCase);
    public static JavaScriptSerializer Json() {
        return new JavaScriptSerializer { MaxJsonLength=Int32.MaxValue, RecursionLimit=64 };
    }
    public Library(string home) {
        root=home;
        Notes=Directory.CreateDirectory(Path.Combine(home,"Notes")).FullName;
        Exports=Directory.CreateDirectory(Path.Combine(home,"Exports")).FullName;
    }
    static void Check(string segment) {
        if (string.IsNullOrWhiteSpace(segment) || segment.Length>100 || segment!=segment.Trim()
            || segment.EndsWith(".") || segment.IndexOfAny(Path.GetInvalidFileNameChars())>=0
            || Regex.IsMatch(segment, @"^(CON|PRN|AUX|NUL|COM\d|LPT\d)(\.|$)", RegexOptions.IgnoreCase))
            throw new IOException("Use a short name without reserved characters.");
    }
    public string PathFor(string id,bool folder=false) {
        string p=Notes;
        if (String.IsNullOrEmpty(id) && folder) return p;
        var parts=id.Split('/');
        if(parts.Length>12) throw new IOException("Too many nested folders.");
        for(int i=0;i<parts.Length;i++){
            Check(parts[i]);
            p=Path.Combine(p,parts[i]+(!folder && i==parts.Length-1?".wnote":""));
            if((Directory.Exists(p)||File.Exists(p)) && (File.GetAttributes(p)&FileAttributes.ReparsePoint)!=0)
                throw new IOException("Linked paths cannot be opened.");
        }
        if(p.Length>238) throw new IOException("Path is too long.");
        return p;
    }
    public string PdfName(string title) {
        Check(title);
        string p=Path.Combine(Exports,title+".pdf");
        for(int i=2;File.Exists(p);i++)p=Path.Combine(Exports,title+" ("+i+").pdf");
        return p;
    }
    void Scan(string dir,string prefix,List<string> pages,List<string> folders){
        foreach(var path in Directory.EnumerateFileSystemEntries(dir)){
            var a=File.GetAttributes(path);
            if((a&(FileAttributes.ReparsePoint|FileAttributes.Hidden))!=0)continue;
            var id=prefix+Path.GetFileName(path);
            if((a&FileAttributes.Directory)!=0){folders.Add(id);Scan(path,id+"/",pages,folders);}
            else if(path.EndsWith(".wnote", StringComparison.OrdinalIgnoreCase))pages.Add(id.Substring(0,id.Length-6));
        }
    }
    static void Atomic(string path,Action<Stream> write,bool replace){
        var tmp=path+"."+Guid.NewGuid().ToString("N").Substring(0,7)+".tmp";
        try {
            using(var s=new FileStream(tmp,FileMode.CreateNew,FileAccess.ReadWrite,FileShare.None)){
                write(s);s.Flush(true);
            }
            if(replace) File.Replace(tmp,path,null);
            else File.Move(tmp,path);
        } finally {if(File.Exists(tmp))File.Delete(tmp);}
    }
    static string AssetKey(string key) {
        if(!Regex.IsMatch(key,@"^[a-z0-9-]{1,64}\.(png|jpeg)$"))throw new IOException("Invalid image ID.");
        return "media/"+key;
    }
    static byte[] Read(ZipArchiveEntry entry,long limit) {
        if(entry==null||entry.Length>limit)throw new IOException("Missing data or file too large.");
        using(var s=entry.Open())using(var ms=new MemoryStream()){s.CopyTo(ms);return ms.ToArray();}
    }
    string PageField(string path, string key) {
        using(var stream=File.OpenRead(path))
        using(var archive=new ZipArchive(stream,ZipArchiveMode.Read)){
            var bytes=Read(archive.GetEntry("page.json"),33554432);
            var doc=Json().Deserialize<Map>(Encoding.UTF8.GetString(bytes));
            object value;
            return doc.TryGetValue(key,out value) ? value as string : null;
        }
    }
    object Unpack(Stream stream,string createdAt=null){
        using(var z=new ZipArchive(stream,ZipArchiveMode.Read)){
            var doc=Json().Deserialize<Map>(Encoding.UTF8.GetString(Read(z.GetEntry("page.json"),33554432)));
            if(Convert.ToInt32(doc["version"])!=1)throw new IOException("Unsupported .wnote version.");
            var assets=new Map();long total=0;
            foreach(var entry in z.Entries.Where(e=>e.FullName.StartsWith("media/"))){
                if(AssetKey(entry.Name)!=entry.FullName || (total+=entry.Length)>100*1024*1024)throw new IOException("Invalid image data or more than 100 MB of images.");
                assets[entry.Name]=Convert.ToBase64String(Read(entry,32*1024*1024));
            }
            return new {doc,assets,createdAt};
        }
    }
    void Write(string id,Map doc,Map media,bool create){
        string path=PathFor(id);
        long expected;
        if(!create && (!versions.TryGetValue(id,out expected)||!File.Exists(path)||File.GetLastWriteTimeUtc(path).Ticks!=expected))
            throw new IOException("This file changed outside WhyNote. Use Save a copy.");
        if(create&&File.Exists(path))throw new IOException("A page with this name already exists.");
        byte[] text=Encoding.UTF8.GetBytes(Json().Serialize(doc));
        if(text.Length>33554432)throw new IOException("Page too long. Start a new page.");
        long total=0;
        Atomic(path,s=>{
            using(var old=create?null:new ZipArchive(File.OpenRead(path),ZipArchiveMode.Read))
            using(var z=new ZipArchive(s,ZipArchiveMode.Create,true)){
                using(var w=z.CreateEntry("page.json",CompressionLevel.Fastest).Open())w.Write(text,0,text.Length);
                foreach(var item in media){
                    string key=AssetKey(item.Key);
                    var data=item.Value==null?null:Convert.FromBase64String((string)item.Value);
                    var existing=data==null&&old!=null?old.GetEntry(key):null;
                    if(data==null&&existing==null)throw new IOException("Missing image " + key);
                    long length=data==null?existing.Length:data.Length;
                    if(length>32*1024*1024||(total+=length)>100*1024*1024)throw new IOException("Image too large for this page.");
                    using(var w=z.CreateEntry(key,CompressionLevel.NoCompression).Open()){
                        if(data!=null)w.Write(data,0,data.Length);
                        else using(var input=existing.Open())input.CopyTo(w);
                    }
                }
            }
        },!create);
        versions[id]=File.GetLastWriteTimeUtc(path).Ticks;
    }
    public object OpenFile(string file){
        if(!Regex.IsMatch(file,@"^[a-zA-Z]:[\\/]")||!file.EndsWith(".wnote",StringComparison.OrdinalIgnoreCase))
            throw new IOException("Choose a local .wnote file.");
        string full=Path.GetFullPath(file),prefix=Notes+Path.DirectorySeparatorChar;
        if(!File.Exists(full))throw new IOException("Page not found.");
        if(full.StartsWith(prefix,StringComparison.OrdinalIgnoreCase)){
            var id=full.Substring(prefix.Length,full.Length-prefix.Length-6).Replace('\\','/');
            PathFor(id);
            return new {page=id};
        }
        using(var stream=File.OpenRead(full)){
            if(stream.Length>110*1024*1024)throw new IOException("This file is too large.");
            return new {name=Path.GetFileNameWithoutExtension(full),data=Unpack(stream,File.GetCreationTimeUtc(full).ToString("o"))};
        }
    }
    public object Run(string op,Map m){
        var id=m.ContainsKey("path")?(string)m["path"]:"";
        var prefs=Path.Combine(root,"app","workspace.json");
        switch(op){
        case "list":
            var pages=new List<string>();var folders=new List<string>();
            Scan(Notes,"",pages,folders);
            object settings=null;
            try {if(File.Exists(prefs))settings=Json().Deserialize<Map>(File.ReadAllText(prefs));} catch(ArgumentException){}
            var dates=new Dictionary<string,long>();
            foreach(var page in pages){
                try {
                    string file=PathFor(page);
                    long stamp=File.GetLastWriteTimeUtc(file).Ticks;
                    Tuple<long,long> cached;
                    if(createdDates.TryGetValue(file,out cached) && cached.Item1==stamp) {
                        dates[page]=cached.Item2;
                        continue;
                    }
                    DateTimeOffset created;
                    if(!DateTimeOffset.TryParse(PageField(file,"createdAt"),out created))
                        created=new DateTimeOffset(File.GetCreationTimeUtc(file));
                    dates[page]=created.ToUnixTimeMilliseconds();
                    createdDates[file]=Tuple.Create(stamp,dates[page]);
                } catch(Exception) { /* A damaged note must not prevent browsing other pages. */ }
            }
            return new {pages,folders,dates,settings,notes=Notes,exports=Exports,
                build=System.Diagnostics.FileVersionInfo.GetVersionInfo(typeof(Library).Assembly.Location).FilePrivatePart,
                version=typeof(Library).Assembly.GetName().Version.ToString(3)};
        case "prefs":
            var bytes=Encoding.UTF8.GetBytes(Json().Serialize(m["settings"]));
            var backup = Path.Combine(root,"app","workspace-before-1.3.json");
            if(File.Exists(prefs) && !File.Exists(backup)) File.Copy(prefs,backup);
            Atomic(prefs,s=>s.Write(bytes,0,bytes.Length),File.Exists(prefs));return true;
        case "read":
            string p=PathFor(id);
            using(var stream=File.OpenRead(p)){
                var data=Unpack(stream,File.GetCreationTimeUtc(p).ToString("o"));versions[id]=File.GetLastWriteTimeUtc(p).Ticks;return data;
            }
        case "import":
            using(var stream=new MemoryStream(Convert.FromBase64String((string)m["bytes"])))return Unpack(stream);
        case "new":case "save":
            Write(id,(Map)m["doc"],(Map)m["assets"],op=="new");return true;
        case "folder":
            var folder=PathFor(id,true);
            if(Directory.Exists(folder))throw new IOException("Folder already exists.");
            Directory.CreateDirectory(folder);return true;
        case "move":
            string dest=(string)m["to"];bool dir=(bool)m["folder"];
            string src=PathFor(id,dir),target=PathFor(dest,dir);
            if(id==""||dest=="")throw new IOException("Missing name.");
            if(dir)Directory.Move(src,target);else File.Move(src,target);
            foreach(string key in versions.Keys.Where(k=>dir?k.StartsWith(id+"/"):k==id).ToArray()){
                var stamp=versions[key];versions.Remove(key);versions[dest+key.Substring(id.Length)]=stamp;
            }
            return true;
        case "trash":
            if(id=="")throw new IOException("Missing name.");
            if(m.ContainsKey("expectedID") && PageField(PathFor(id),"id")!=(string)m["expectedID"])
                throw new IOException("The page has changed. Refresh the library.");
            if((bool)m["folder"])Directory.Delete(PathFor(id,true),false);
            else if(m.ContainsKey("permanent") && (bool)m["permanent"]) File.Delete(PathFor(id));
            else FileSystem.DeleteFile(PathFor(id),UIOption.OnlyErrorDialogs,RecycleOption.SendToRecycleBin,UICancelOption.ThrowException);
            if(!(bool)m["folder"])versions.Remove(id);
            return true;
        default:throw new ArgumentException("Unknown command.");
        }
    }
}
