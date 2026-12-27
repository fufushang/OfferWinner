using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;

[assembly: AssemblyProduct("OfferWinner")]
[assembly: AssemblyTitle("OfferWinner upgrade launcher")]
// Existing clients insist on installing and relaunching Interview Assistant.exe.
// Keep the bridge only in the update archive, outside the public download.
internal static class LegacyLauncher {
    [STAThread]
    static void Main(string[] args) {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        var start = new ProcessStartInfo(Path.Combine(root, "OfferWinner.exe"));
        start.UseShellExecute = false;
        start.WorkingDirectory = root;
        foreach (string arg in args) {
            if (arg.StartsWith("--user-data-dir=", StringComparison.Ordinal) &&
                !arg.Contains("\"") && !arg.EndsWith("\\")) {
                start.Arguments = "\"" + arg + "\"";
                break;
            }
        }
        Process.Start(start);
    }
}
