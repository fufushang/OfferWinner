param([string]$sequence)
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public class FixtureKeyboard {
 [StructLayout(LayoutKind.Sequential)] struct Input {public uint type; public Data data;}
 [StructLayout(LayoutKind.Explicit)] struct Data {[FieldOffset(0)] public Keyboard key; [FieldOffset(0)] public Mouse mouse;}
 [StructLayout(LayoutKind.Sequential)] struct Mouse { public int x,y;public uint data,flags,time; public IntPtr extra;}
 [StructLayout(LayoutKind.Sequential)] struct Keyboard {public ushort vk,scan;public uint flags,time;public IntPtr extra;}
 [DllImport("user32.dll",SetLastError=true)] static extern uint SendInput(uint n,Input[] input,int size);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out int pid);
 public static string Foreground(){int pid;GetWindowThreadProcessId(GetForegroundWindow(),out pid);return System.Diagnostics.Process.GetProcessById(pid).ProcessName;}
 public static void Send(string text) {
 var events=new List<Input>();
 Action<int,int,int> add=(vk,ch,flags)=>events.Add(new Input{type=1,data=new Data{key=new Keyboard{vk=(ushort)vk,scan=(ushort)ch,flags=(uint)flags}}});
 foreach(char c in text) {
 if(c=='#'||c=='@'||c=='!') {int key=c=='#'?0x48:c=='!'?0x42:0x0D;add(17,0,0);add(key,0,0);add(key,0,2);add(17,0,2);}
 else {add(0,c,4);add(0,c,6);}
 }
 if(SendInput((uint)events.Count,events.ToArray(),Marshal.SizeOf(typeof(Input)))!=events.Count)throw new Exception("Input delivery failed");
 }
}
"@
[FixtureKeyboard]::Send($sequence)
[FixtureKeyboard]::Foreground()
