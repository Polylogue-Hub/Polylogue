using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Windows.Forms;

internal static class Setup
{
    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                "Programs", "Polylogue");
        string installation = Path.Combine(root, "2.1");
        string launcher = Path.Combine(installation, "desktop", "Polylogue.exe");
        if (MessageBox.Show("将 Polylogue 2.1 安装到当前 Windows 账户。\n\n" + installation,
                "安装 Polylogue 2.1", MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK)
            return;
        string staging = Path.Combine(root, "setup-" + Guid.NewGuid().ToString("N"));
        try
        {
            Directory.CreateDirectory(root);
            if (!File.Exists(launcher))
            {
                if (Directory.Exists(installation))
                    throw new IOException("目标目录已存在。请先将它移到其他位置，再重新运行安装包。");
                Directory.CreateDirectory(staging);
                using (var payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("Polylogue.payload"))
                using (var archive = new ZipArchive(payload, ZipArchiveMode.Read))
                    archive.ExtractToDirectory(staging);
                Directory.Move(staging, installation);
            }
            string menu = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Polylogue 2.1.lnk");
            if (!File.Exists(menu))
            {
                var shellType = Type.GetTypeFromProgID("WScript.Shell");
                dynamic shell = Activator.CreateInstance(shellType);
                dynamic shortcut = shell.CreateShortcut(menu);
                shortcut.TargetPath = launcher;
                shortcut.WorkingDirectory = Path.GetDirectoryName(launcher);
                shortcut.Save();
            }
            if (MessageBox.Show("安装完成。现在打开 Polylogue？", "Polylogue 2.1", MessageBoxButtons.YesNo) == DialogResult.Yes)
                Process.Start(launcher);
        }
        catch (Exception ex)
        {
            MessageBox.Show(ex.Message, "Polylogue 安装失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally
        {
            if (Directory.Exists(staging))
                try { Directory.Delete(staging, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
    }
}
