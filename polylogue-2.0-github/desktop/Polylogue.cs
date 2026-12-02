using System;
using System.Drawing;
using System.IO;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class Polylogue : Form
{
    private readonly string data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Polylogue");
    private readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill, Visible = false };
    private const string FontName = "Microsoft YaHei UI";
    private readonly float scale;
    private readonly Seg team;
    private readonly Seg server;
    private readonly Label status;
    private readonly Panel welcome;
    private readonly Card teamCard;
    private readonly Label welcomeTitle;
    private readonly Label welcomeSub;
    private Uri teamOrigin;

    [STAThread]
    public static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool first;
        using (var instance = new Mutex(true, @"Local\Polylogue.Workbench.2", out first))
        {
            if (!first)
            {
                MessageBox.Show("Polylogue 已打开，请切换到现有窗口。", "Polylogue");
                return;
            }
            try { Application.Run(new Polylogue()); }
            finally { instance.ReleaseMutex(); }
        }
    }

    private int S(int v) { return (int)Math.Round(v * scale); }

    private Polylogue()
    {
        using (var g = CreateGraphics()) scale = g.DpiX / 96f;
        Text = "Polylogue · 多人多 Agent 合作开发";
        Font = new Font(FontName, 9.5f);
        BackColor = Color.FromArgb(243, 243, 245);
        var area = Screen.PrimaryScreen.WorkingArea;
        ClientSize = new Size(Math.Min(S(1180), (int)(area.Width * 0.9)), Math.Min(S(820), (int)(area.Height * 0.88)));
        MinimumSize = new Size(Math.Min(S(800), area.Width), Math.Min(S(560), area.Height));
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }
        StartPosition = FormStartPosition.CenterScreen;
        team = new Seg("合作模式") { Enabled = false, Active = true };
        server = new Seg("⚙  合作服务器") { Enabled = false, Ghost = true };
        status = new Label { AutoSize = false, Text = "正在加载工作台…", ForeColor = Color.FromArgb(110, 115, 125),
            TextAlign = ContentAlignment.MiddleLeft, Font = new Font(FontName, 9f) };
        var bar = new Panel { Dock = DockStyle.Top, Height = S(56), BackColor = Color.FromArgb(243, 243, 245) };
        bar.Paint += (s, e) => { using (var p = new Pen(Color.FromArgb(225, 226, 230)))
            e.Graphics.DrawLine(p, 0, bar.Height - 1, bar.Width, bar.Height - 1); };
        var pill = new Panel { Left = S(16), Top = S(10), Height = S(36), Width = S(112), BackColor = Color.FromArgb(243, 243, 245) };
        pill.Paint += (s, e) => { e.Graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            using (var path = Seg.Round(new Rectangle(0, 0, pill.Width - 1, pill.Height - 1), pill.Height))
            using (var b = new SolidBrush(Color.FromArgb(229, 230, 234))) e.Graphics.FillPath(b, path); };
        team.SetBounds(S(4), S(4), S(104), S(28));
        pill.Controls.Add(team);
        server.SetBounds(0, S(10), S(128), S(36));
        status.SetBounds(0, S(10), S(420), S(36));
        bar.Controls.AddRange(new Control[] { pill, status, server });
        bar.Resize += (s, e) => {
            server.Left = bar.Width - server.Width - S(16);
            status.Left = pill.Right + S(16);
            status.Width = Math.Max(S(80), server.Left - status.Left - S(12));
        };
        welcome = new Panel { Dock = DockStyle.Fill, BackColor = Color.FromArgb(247, 247, 249) };
        welcomeTitle = new Label { Text = "Polylogue 合作开发", AutoSize = false, TextAlign = ContentAlignment.MiddleCenter,
            Font = new Font(FontName, 24f, FontStyle.Bold), ForeColor = Color.FromArgb(31, 35, 41) };
        welcomeSub = new Label { Text = "连接团队合作服务器，与成员和多个 Agent 协同开发、审查与交付。",
            AutoSize = false, TextAlign = ContentAlignment.MiddleCenter, Font = new Font(FontName, 10.5f),
            ForeColor = Color.FromArgb(110, 115, 125) };
        teamCard = new Card("合作模式", "你、组员与多个 Agent 同处一个开发房间。邀请组员、共享代码文件、互相调用 Agent。",
            "连接合作服务器", Color.FromArgb(18, 150, 110));
        welcome.Controls.AddRange(new Control[] { welcomeTitle, welcomeSub, teamCard });
        welcome.Resize += (s, e) => LayoutWelcome();
        Controls.Add(view);
        Controls.Add(welcome);
        Controls.Add(bar);
        bar.PerformLayout();
        LayoutWelcome();
        Shown += Initialize;
        team.Click += (sender, args) => SelectTeam();
        teamCard.Click += (sender, args) => { if (team.Enabled) SelectTeam(); };
        server.Click += (sender, args) => ConfigureServer();
    }

    private void LayoutWelcome()
    {
        int cw = S(380), ch = S(240);
        int left = Math.Max(S(16), (welcome.Width - cw) / 2);
        int top = Math.Max(S(120), (welcome.Height - ch) / 2 + S(20));
        welcomeTitle.SetBounds(0, top - S(110), welcome.Width, S(54));
        welcomeSub.SetBounds(0, top - S(54), welcome.Width, S(30));
        teamCard.SetBounds(left, top, cw, ch);
    }

    private void SetConnected(bool connected)
    {
        team.Active = true;
        welcome.Visible = !connected;
        view.Visible = connected;
    }

    private async void Initialize(object sender, EventArgs args)
    {
        try
        {
            Directory.CreateDirectory(data);
            Uri saved;
            if (TeamAddress(ReadServer(), out saved))
                teamOrigin = saved;
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(data, "WebView2"));
            await view.EnsureCoreWebView2Async(environment);
            var core = view.CoreWebView2;
            core.Settings.UserAgent += " PolylogueDesktop/2.0";
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.NavigationStarting += OnNavigation;
            core.BasicAuthenticationRequested += (s, e) => {
                Uri target;
                if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out target) || !SameOrigin(target, teamOrigin))
                {
                    e.Cancel = true;
                    return;
                }
                string user, pass;
                bool retry = (DateTime.UtcNow - lastAuto).TotalSeconds < 15;
                if (!retry && LoadCredential(out user, out pass))
                {
                    lastAuto = DateTime.UtcNow;
                    e.Response.UserName = user;
                    e.Response.Password = pass;
                    return;
                }
                if (retry) ClearCredential();
                if (PromptCredential(out user, out pass))
                {
                    e.Response.UserName = user;
                    e.Response.Password = pass;
                }
                else e.Cancel = true;
            };
            core.NewWindowRequested += (s, e) => {
                e.Handled = true;
                Uri target;
                if (Uri.TryCreate(e.Uri, UriKind.Absolute, out target) && SameOrigin(target, teamOrigin))
                    core.Navigate(target.AbsoluteUri);
            };
            core.NavigationCompleted += (s, e) => {
                if (e.IsSuccess) status.Text = teamOrigin != null ? teamOrigin.Host : "";
                else if (e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                    status.Text = "连接失败，请检查服务器地址、网关账号和 HTTPS 证书。";
            };
            team.Enabled = teamCard.Enabled = true;
            server.Enabled = true;
            if (teamOrigin != null) SelectTeam();
            else status.Text = "请先配置合作服务器地址";
        }
        catch (Exception ex)
        {
            status.Text = "工作台无法启动";
            MessageBox.Show(this, ex.Message, "WebView2 初始化失败");
        }
    }

    private DateTime lastAuto = DateTime.MinValue;

    private string CredentialFile { get { return Path.Combine(data, "gateway.cred"); } }

    private bool LoadCredential(out string user, out string pass)
    {
        user = pass = null;
        try
        {
            if (!File.Exists(CredentialFile)) return false;
            var raw = ProtectedData.Unprotect(File.ReadAllBytes(CredentialFile), null, DataProtectionScope.CurrentUser);
            var parts = System.Text.Encoding.UTF8.GetString(raw).Split(new[] { '\n' }, 3);
            Uri origin;
            if (parts.Length != 3 || !TeamAddress(parts[0], out origin) ||
                !SameOrigin(origin, teamOrigin) || parts[1].Length == 0)
                return false;
            user = parts[1]; pass = parts[2];
            return true;
        }
        catch (Exception) { return false; }
    }

    private void ClearCredential()
    {
        try { File.Delete(CredentialFile); } catch (IOException) { }
    }

    private bool PromptCredential(out string user, out string pass)
    {
        user = pass = null;
        using (var form = new Form { Text = "网关登录", ClientSize = new Size(S(400), S(220)), Font = Font,
                   FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterParent,
                   MaximizeBox = false, MinimizeBox = false })
        {
            var u = new TextBox { Left = S(14), Top = S(36), Width = S(372) };
            var p = new TextBox { Left = S(14), Top = S(94), Width = S(372), UseSystemPasswordChar = true };
            var remember = new CheckBox { Left = S(14), Top = S(128), Width = S(372), Checked = true,
                Text = "记住登录（加密保存在本机，下次自动登录）" };
            var ok = new Button { Left = S(280), Top = S(170), Width = S(106), Height = S(34), Text = "登录" };
            form.Controls.AddRange(new Control[] {
                new Label { Left = S(14), Top = S(12), Width = S(372), Text = "网关用户名" }, u,
                new Label { Left = S(14), Top = S(70), Width = S(372), Text = "网关密码" }, p, remember, ok });
            form.AcceptButton = ok;
            ok.Click += (s, e) => {
                if (u.Text.Length == 0 || p.Text.Length == 0) return;
                form.DialogResult = DialogResult.OK;
            };
            if (form.ShowDialog(this) != DialogResult.OK) return false;
            user = u.Text; pass = p.Text;
            if (remember.Checked && teamOrigin != null)
            {
                try
                {
                    var bytes = ProtectedData.Protect(System.Text.Encoding.UTF8.GetBytes(teamOrigin.AbsoluteUri + "\n" + user + "\n" + pass), null, DataProtectionScope.CurrentUser);
                    File.WriteAllBytes(CredentialFile, bytes);
                }
                catch (Exception) { }
            }
            lastAuto = DateTime.UtcNow;
            return true;
        }
    }

    private string ReadServer()
    {
        var saved = Path.Combine(data, "team-server.txt");
        if (File.Exists(saved)) return File.ReadAllText(saved).Trim();
        var configuration = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "team-server.txt");
        return File.Exists(configuration) ? File.ReadAllText(configuration).Trim() : "";
    }

    private static bool TeamAddress(string value, out Uri address)
    {
        return Uri.TryCreate(value.Trim(), UriKind.Absolute, out address) && address.Scheme == "https" &&
            address.UserInfo.Length == 0 && address.PathAndQuery == "/" && address.Fragment.Length == 0;
    }

    private void ConfigureServer()
    {
        using (var form = new Form { Text = "合作服务器", ClientSize = new Size(S(450), S(140)), Font = Font,
                   FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterParent,
                   MaximizeBox = false, MinimizeBox = false })
        {
            var hint = new Label { Left = S(14), Top = S(12), Width = S(422), Height = S(24), Text = "输入合作服务器的 HTTPS 根地址，例如 https://example.com" };
            var input = new TextBox { Left = S(14), Top = S(42), Width = S(422), Text = teamOrigin == null ? "" : teamOrigin.AbsoluteUri };
            var save = new Button { Left = S(316), Top = S(88), Width = S(120), Height = S(34), Text = "保存并连接" };
            save.Click += (s, e) => {
                Uri updated;
                if (!TeamAddress(input.Text, out updated))
                {
                    MessageBox.Show(form, "请输入合作服务器的 HTTPS 根地址。", "合作服务器");
                    return;
                }
                try
                {
                    File.WriteAllText(Path.Combine(data, "team-server.txt"), updated.AbsoluteUri);
                    if (!SameOrigin(updated, teamOrigin)) lastAuto = DateTime.MinValue;
                    teamOrigin = updated;
                    form.DialogResult = DialogResult.OK;
                }
                catch (IOException ex) { MessageBox.Show(form, ex.Message, "保存失败"); }
            };
            form.Controls.AddRange(new Control[] { hint, input, save });
            form.AcceptButton = save;
            if (form.ShowDialog(this) == DialogResult.OK) SelectTeam();
        }
    }

    private static bool SameOrigin(Uri uri, Uri origin)
    {
        return origin != null && uri.Scheme == origin.Scheme &&
            String.Equals(uri.IdnHost, origin.IdnHost, StringComparison.OrdinalIgnoreCase) && uri.Port == origin.Port && uri.UserInfo.Length == 0;
    }

    private void OnNavigation(object sender, CoreWebView2NavigationStartingEventArgs args)
    {
        Uri target;
        if (Uri.TryCreate(args.Uri, UriKind.Absolute, out target) && SameOrigin(target, teamOrigin))
            return;
        args.Cancel = true;
    }

    private void SelectTeam()
    {
        if (teamOrigin == null)
        {
            ConfigureServer();
            return;
        }
        SetConnected(true);
        status.Text = "正在连接合作服务器…";
        view.CoreWebView2.Navigate(teamOrigin.AbsoluteUri);
    }
}
