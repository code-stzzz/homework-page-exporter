using System;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;

internal static class Launcher
{
    private static int Main()
    {
        try
        {
            var config = File.ReadAllLines(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "launcher.settings"));
            if (config.Length != 2 || !File.Exists(config[0]) || !Directory.Exists(config[1]))
                throw new InvalidOperationException("Local homework connector needs to be configured again.");

            var options = new ProcessStartInfo(config[0], "-m homework_feedback.native_host")
            {
                WorkingDirectory = config[1],
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true
            };
            using (var child = Process.Start(options))
            {
                Task.Run(() =>
                {
                    try { Console.OpenStandardInput().CopyTo(child.StandardInput.BaseStream); }
                    catch (IOException) { }
                    finally { try { child.StandardInput.Close(); } catch (IOException) { } }
                });
                child.StandardOutput.BaseStream.CopyTo(Console.OpenStandardOutput());
                child.WaitForExit();
                return child.ExitCode;
            }
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }
}
