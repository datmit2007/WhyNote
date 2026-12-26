using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

// Test-only, isolated storage. No WinForms window or connection to the user's notes.
class Bridge {
    static void Main() {
        Console.InputEncoding=new UTF8Encoding(false);
        Console.OutputEncoding=new UTF8Encoding(false);
        string home=AppDomain.CurrentDomain.BaseDirectory;
        if(!File.Exists(Path.Combine(home,"test-only")))return;
        Directory.CreateDirectory(Path.Combine(home,"app"));
        var library=new Library(home);
        string line;
        while((line=Console.ReadLine())!=null){
            try {
                var m=Library.Json().Deserialize<Dictionary<string,object>>(line);
                var result=library.Run((string)m["op"],m);
                Console.WriteLine(Library.Json().Serialize(new {result}));
            } catch(Exception e){Console.WriteLine(Library.Json().Serialize(new {error=e.Message}));}
        }
    }
}
