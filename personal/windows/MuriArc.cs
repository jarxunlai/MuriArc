// Windows-only WebView2 host. No application commands or credentials cross the web/native boundary.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        string mode = "desktop";
        string home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                   "MuriArc-Personal-Preview");
        foreach (string arg in args)
        {
            if (arg == "--browser" || arg == "--stop" || arg == "--access" || arg == "--update")
                mode = arg.Substring(2);
            else if (arg.StartsWith("--home=", StringComparison.Ordinal)) home = arg.Substring(7);
            else return;
        }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new PersonalWindow(mode, home));
    }
}

internal sealed class PersonalWindow : Form
{
    private readonly string folder = AppDomain.CurrentDomain.BaseDirectory;
    private readonly string mode;
    private readonly string home;
    private readonly WebView2 web = new WebView2();
    private readonly Label message = new Label();
    private readonly FlowLayoutPanel actions = new FlowLayoutPanel();
    private readonly Label status = new Label();
    private readonly Button refresh;
    private bool busy;
    private static readonly Color Ink = Color.FromArgb(33, 52, 70);
    private static readonly Color Teal = Color.FromArgb(4, 104, 99);

    public PersonalWindow(string mode, string home)
    {
        this.mode = mode;
        this.home = home;
        Text = "MuriArc  ·  个人版预览";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font = new Font("Microsoft YaHei UI", 9F);
        BackColor = Color.White;
        ForeColor = Ink;
        AutoScaleMode = AutoScaleMode.None;
        StartPosition = FormStartPosition.CenterScreen;
        bool desktop = mode == "desktop";
        Size screen = Screen.PrimaryScreen.WorkingArea.Size;
        float scale;
        using (var graphics = Graphics.FromHwnd(IntPtr.Zero)) scale = graphics.DpiX / 96f;
        ClientSize = desktop ? new Size(Math.Min((int)(1280 * scale), screen.Width - 56),
                                        Math.Min((int)(840 * scale), screen.Height - 86))
                             : new Size((int)(500 * scale), (int)(192 * scale));
        MinimumSize = desktop ? new Size(Math.Min((int)(720 * scale), Width), Math.Min(520, Height)) : Size;
        var bar = new Panel { Height = Math.Max(44, Font.Height + 26), BackColor = Color.FromArgb(242, 247, 247),
                              Padding = new Padding(14, 4, 8, 4), Dock = DockStyle.Bottom };
        actions.Dock = DockStyle.Right;
        actions.AutoSize = true;
        actions.WrapContents = false;
        status.TextAlign = ContentAlignment.MiddleLeft;
        status.Dock = DockStyle.Fill;
        status.ForeColor = Ink;
        status.AutoEllipsis = true;
        status.Text = "仅此电脑   ·   仅限合成数据试用";
        bar.Controls.Add(status);
        bar.Controls.Add(actions);
        AddAction("敏感操作验证", ShowAccess);
        refresh = AddAction("刷新", delegate { web.Reload(); });
        refresh.Enabled = false;
        AddAction("在浏览器打开", async delegate
        {
            SetBusy(true, "正在确认本机服务…");
            if (await Run("start")) OpenBrowser();
            SetBusy(false, "");
        });
        AddAction("停止服务", Stop);
        message.Dock = DockStyle.Fill;
        message.Font = new Font(Font.FontFamily, 11F);
        message.TextAlign = ContentAlignment.MiddleCenter;
        message.Padding = new Padding(24);
        message.ForeColor = Ink;
        web.Dock = DockStyle.Fill;
        web.Visible = false;
        Controls.Add(web);
        Controls.Add(message);
        if (desktop) Controls.Add(bar);
        Shown += async delegate
        {
            if (mode == "stop") Stop(null, EventArgs.Empty);
            else if (mode == "update")
            {
                SetBusy(true, "正在核对新版本，已打开的页面可继续使用…");
                if (await Run("update"))
                    MessageBox.Show(this, "已启用此版本。已打开的页面可以继续使用，保存后刷新即可查看新版。下次请从这个目录启动。",
                                    Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
                SetBusy(false, "");
                Close();
            }
            else if (mode == "access")
            {
                SetBusy(true, "请在私密终端查看敏感操作的验证密码。");
                await Run("show-access");
                SetBusy(false, "");
                Close();
            }
            else await StartPersonal();
        };
        FormClosing += (sender, e) =>
        {
            if (busy && e.CloseReason == CloseReason.UserClosing) e.Cancel = true;
        };
    }

    private Button AddAction(string label, EventHandler handler)
    {
        var button = new Button { Text = label, AutoSize = true, FlatStyle = FlatStyle.Flat,
                                  ForeColor = Teal, Padding = new Padding(6, 0, 6, 0),
                                  Cursor = Cursors.Hand, Margin = new Padding(2, 2, 2, 2) };
        button.FlatAppearance.BorderSize = 0;
        button.Click += handler;
        actions.Controls.Add(button);
        return button;
    }

    private void SetBusy(bool value, string text)
    {
        busy = value;
        actions.Enabled = !value;
        UseWaitCursor = value;
        message.Text = text;
        message.Visible = value || !web.Visible;
        if (message.Visible) message.BringToFront();
    }

    private static string Digest(string path)
    {
        using (var hasher = SHA256.Create())
        using (var stream = File.OpenRead(path))
            return BitConverter.ToString(hasher.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    // The launcher pins the list. The web controller checks its own full web asset manifest.
    private void VerifyRuntime()
    {
        string manifest = Path.Combine(folder, "runtime", "files.sha256");
        if (Digest(manifest) != Package.Catalog) throw new InvalidDataException();
        foreach (string line in File.ReadLines(manifest, Encoding.UTF8))
        {
            string path = Path.Combine(folder, line.Substring(66));
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0 ||
                Digest(path) != line.Substring(0, 64)) throw new InvalidDataException();
        }
    }

    private ProcessStartInfo Controller(string action)
    {
        // These arguments never contain a password, bearer value or session.
        if (home.Contains("\"") || home.Length < 4 || home[1] != ':' || home[2] != '\\')
            throw new InvalidDataException();
        string runtime = Path.Combine(folder, "runtime");
        var start = new ProcessStartInfo(Path.Combine(runtime, "python", "python.exe"),
            "-IB controller.py " + action + " \"" + home.TrimEnd('\\') + "\"");
        start.WorkingDirectory = runtime;
        start.UseShellExecute = false;
        start.CreateNoWindow = action != "show-access";
        return start;
    }

    private async Task<bool> Run(string action)
    {
        int code;
        try
        {
            code = await Task.Run(() =>
            {
                VerifyRuntime();
                using (var proc = Process.Start(Controller(action)))
                {
                    proc.WaitForExit();
                    return proc.ExitCode;
                }
            });
        }
        catch { code = 16; }
        if (code == 0) return true;
        if (code == 18)
        {
            MessageBox.Show(this, "新版已准备好，当前服务保持原状。下次正常停止服务后，请从这个新目录启动。仅关闭窗口不会停止服务。",
                            Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
            return false;
        }
        string text;
        switch (code)
        {
            case 10: text = "请使用本机固定磁盘上的独立数据目录。"; break;
            case 11: text = "没有完整安装，或上次初始化中断。请保留原目录，程序不会重建数据库。"; break;
            case 12: text = "数据与程序包不匹配。请将原程序包放回首次启动时的目录。"; break;
            case 13: text = "个人版端口已占用。请检查是否有其他实例正在运行，勿关闭不明进程。"; break;
            case 16: text = "运行文件缺失或已更改。请核对压缩包并完整解压。"; break;
            case 17: text = "此电脑的数据库工具无法使用当前路径。请将程序解压到本机英文目录，例如 D:\\MuriArc，并使用系统支持的目录名。"; break;
            default: text = action == "update"
                            ? "更新未完成。请保留两个程序目录和数据，检查版本兼容性及服务状态。"
                            : "本机服务未能完成操作。请检查磁盘空间、目录权限及是否正在重复启动。";
                     break;
        }
        MessageBox.Show(this, text + "\n\n数据目录\n" + home + "\n\n错误代码 " + code,
                        Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        return false;
    }

    private async Task StartPersonal()
    {
        SetBusy(true, "正在准备 MuriArc 个人版\n\n首次启动会在本机创建空库，请保留此窗口。");
        bool ready = await Run("start");
        if (!ready || mode == "browser")
        {
            if (ready) OpenBrowser();
            SetBusy(false, "");
            Close();
            return;
        }
        status.Text = "仅此电脑   ·   " + Package.Origin + "   ·   仅限合成数据试用";
        try
        {
            var options = new CoreWebView2EnvironmentOptions();
#if PERSONAL_E2E
            // Compiled only for the disposable Playwright host, never for the delivered executable.
            options.AdditionalBrowserArguments = Environment.GetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS");
#endif
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(home, "webview2"), options);
            await web.EnsureCoreWebView2Async(env);
            var core = web.CoreWebView2;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.NavigationStarting += (sender, e) =>
            {
                if (!e.Uri.StartsWith(Package.Origin, StringComparison.Ordinal)) e.Cancel = true;
            };
            core.NewWindowRequested += (sender, e) => e.Handled = true;
            core.PermissionRequested += (sender, e) => e.State = CoreWebView2PermissionState.Deny;
            web.Visible = true;
            refresh.Enabled = true;
            SetBusy(false, "");
            core.Navigate(Package.Origin);
        }
        catch
        {
            web.Visible = false;
            SetBusy(false, "桌面窗口需要 Microsoft Edge WebView2 Runtime。\n\n本机服务已启动，可用下方按钮在浏览器打开。");
        }
    }

    private void OpenBrowser()
    {
        try
        {
            // Preserve only the view route. Do not copy cookies, queries or any credentials.
            string fragment = !refresh.Enabled || web.Source == null ? "" : web.Source.Fragment;
            if (!fragment.StartsWith("#/", StringComparison.Ordinal) ||
                fragment.Any(c => !(char.IsLetterOrDigit(c) || "#/-_".Contains(c)))) fragment = "";
            Process.Start(new ProcessStartInfo(Package.Origin + fragment) { UseShellExecute = true });
        }
        catch { MessageBox.Show(this, "请在浏览器打开 " + Package.Origin, Text); }
    }

    private async void ShowAccess(object sender, EventArgs e)
    {
        var button = (Button)sender;
        button.Enabled = false;
        await Run("show-access");
        if (!IsDisposed) button.Enabled = true;
    }

    private async void Stop(object sender, EventArgs e)
    {
        if (MessageBox.Show(this, "桌面和浏览器将同时断开。请先保存两边的工作。\n\n停止本机服务并保留全部数据？",
                            Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question,
                            MessageBoxDefaultButton.Button2) == DialogResult.Yes)
        {
            SetBusy(true, "正在停止本机服务并保存数据…");
            bool stopped = await Run("stop");
            SetBusy(false, "");
            if (stopped) { Close(); return; }
        }
        if (mode == "stop") Close();
    }
}
