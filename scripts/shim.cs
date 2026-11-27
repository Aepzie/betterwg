// Stand-in for wireguard.exe once betterwg has taken over.
//
// Started without arguments (Start menu, shortcut, double click) it opens
// betterwg. Started with arguments it hands over to the real WireGuard, which
// lives next to it as wireguard.orig.exe, and returns that exit code.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;

[assembly: AssemblyTitle("WireGuard (betterwg)")]
[assembly: AssemblyProduct("betterwg-shim")]
[assembly: AssemblyVersion("1.0.0.0")]

static class Shim
{
    // Everything after the program name, with the caller's quoting untouched.
    static string RawArguments()
    {
        string line = Environment.CommandLine;
        int i = 0;
        if (line.Length > 0 && line[0] == '"')
        {
            i = line.IndexOf('"', 1);
            i = i < 0 ? line.Length : i + 1;
        }
        else
        {
            while (i < line.Length && line[i] != ' ') i++;
        }
        return line.Substring(i).TrimStart();
    }

    [STAThread]
    static int Main(string[] args)
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string original = Path.Combine(dir, "wireguard.orig.exe");

        if (args.Length == 0)
        {
            try
            {
                // line 1: program, line 2: arguments, line 3: working directory
                string[] launch = File.ReadAllLines(Path.Combine(dir, "betterwg.launch"));
                if (launch.Length > 0 && File.Exists(launch[0]))
                {
                    // ShellExecute, so the UAC prompt of an elevated betterwg can appear.
                    ProcessStartInfo app = new ProcessStartInfo(launch[0]);
                    app.UseShellExecute = true;
                    if (launch.Length > 1) app.Arguments = launch[1];
                    if (launch.Length > 2 && Directory.Exists(launch[2])) app.WorkingDirectory = launch[2];
                    Process.Start(app);
                    return 0;
                }
            }
            catch (Exception)
            {
                // betterwg is gone or the prompt was declined: fall back to WireGuard itself
            }
        }

        try
        {
            ProcessStartInfo real = new ProcessStartInfo(original, RawArguments());
            real.UseShellExecute = false;
            using (Process p = Process.Start(real))
            {
                p.WaitForExit();
                return p.ExitCode;
            }
        }
        catch (Exception)
        {
            return 1;
        }
    }
}
