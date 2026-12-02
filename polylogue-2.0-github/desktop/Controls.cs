using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Windows.Forms;

internal sealed class Seg : Control
{
    private bool hover, active;
    public bool Ghost;
    public bool Active { get { return active; } set { active = value; Invalidate(); } }

    public Seg(string text)
    {
        Text = text;
        Cursor = Cursors.Hand;
        SetStyle(ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
        Font = new Font("Microsoft YaHei UI", 9.5f);
    }

    public static GraphicsPath Round(Rectangle r, int d)
    {
        var p = new GraphicsPath();
        d = Math.Max(2, Math.Min(d, Math.Min(r.Width, r.Height)));
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
    protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }
    protected override void OnEnabledChanged(EventArgs e) { Invalidate(); base.OnEnabledChanged(e); }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.Clear(Parent == null ? Color.White : Parent.BackColor);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
        var r = new Rectangle(0, 0, Width - 1, Height - 1);
        Color fill = Color.Empty, border = Color.Empty;
        if (Ghost)
        {
            if (hover && Enabled) fill = Color.FromArgb(229, 230, 234);
            border = Color.FromArgb(214, 216, 222);
        }
        else if (active) { fill = Color.White; border = Color.FromArgb(214, 216, 222); }
        else if (hover && Enabled) fill = Color.FromArgb(214, 216, 222);
        if (fill != Color.Empty)
            using (var path = Round(r, Height)) using (var b = new SolidBrush(fill)) g.FillPath(b, path);
        if (border != Color.Empty)
            using (var path = Round(r, Height)) using (var pen = new Pen(border)) g.DrawPath(pen, path);
        var color = !Enabled ? Color.FromArgb(160, 164, 172) : (active ? Color.FromArgb(31, 35, 41) : Color.FromArgb(75, 80, 90));
        using (var f = new Font(Font, active ? FontStyle.Bold : FontStyle.Regular))
        using (var b = new SolidBrush(color))
        using (var fmt = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
            g.DrawString(Text, f, b, new RectangleF(0, 0, Width, Height), fmt);
    }
}

internal sealed class Card : Control
{
    private readonly string title, desc, action;
    private readonly Color accent;
    private bool hover;

    public Card(string title, string desc, string action, Color accent)
    {
        this.title = title; this.desc = desc; this.action = action; this.accent = accent;
        Cursor = Cursors.Hand;
        Enabled = false;
        SetStyle(ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
    }

    protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
    protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }
    protected override void OnEnabledChanged(EventArgs e) { Invalidate(); base.OnEnabledChanged(e); }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        float k = g.DpiX / 96f;
        Func<int, int> S = v => (int)Math.Round(v * k);
        g.Clear(Parent == null ? Color.White : Parent.BackColor);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
        bool on = hover && Enabled;
        var r = new Rectangle(S(2), S(2), Width - S(5), Height - S(5));
        if (on)
            using (var sh = Seg.Round(new Rectangle(r.X, r.Y + S(3), r.Width, r.Height), S(22)))
            using (var b = new SolidBrush(Color.FromArgb(18, 0, 0, 0))) g.FillPath(b, sh);
        using (var path = Seg.Round(r, S(22)))
        {
            using (var b = new SolidBrush(Color.White)) g.FillPath(b, path);
            using (var pen = new Pen(on ? accent : Color.FromArgb(222, 224, 229), on ? S(2) : 1)) g.DrawPath(pen, path);
        }
        int cx = r.X + S(50), cy = r.Y + S(58);
        using (var pen = new Pen(Color.FromArgb(70, accent), S(2))) g.DrawEllipse(pen, cx - S(26), cy - S(26), S(52), S(52));
        using (var b = new SolidBrush(accent)) g.FillEllipse(b, cx - S(9), cy - S(9), S(18), S(18));
        using (var b = new SolidBrush(Color.FromArgb(160, accent)))
        {
            g.FillEllipse(b, cx - S(4), cy - S(34), S(8), S(8));
            g.FillEllipse(b, cx + S(22), cy + S(14), S(8), S(8));
            g.FillEllipse(b, cx - S(30), cy + S(14), S(8), S(8));
        }
        using (var f = new Font("Microsoft YaHei UI", 16f, FontStyle.Bold))
        using (var b = new SolidBrush(Color.FromArgb(31, 35, 41)))
            g.DrawString(title, f, b, r.X + S(24), r.Y + S(106));
        using (var f = new Font("Microsoft YaHei UI", 10f))
        using (var b = new SolidBrush(Color.FromArgb(100, 106, 116)))
            g.DrawString(desc, f, b, new RectangleF(r.X + S(24), r.Y + S(146), r.Width - S(48), S(56)));
        using (var f = new Font("Microsoft YaHei UI", 10.5f, FontStyle.Bold))
        using (var b = new SolidBrush(Enabled ? accent : Color.FromArgb(160, 164, 172)))
            g.DrawString(Enabled ? action + "  →" : "正在加载…", f, b, r.X + S(24), r.Bottom - S(36));
    }
}
