// A small window to type into, with a menu bar, and hands to press real keys with. Used only by windows.mjs.
using System; using System.Collections.Generic; using System.Drawing; using System.IO; using System.Drawing.Imaging; using System.Media; using System.Runtime.InteropServices; using System.Text; using System.Threading; using System.Windows.Forms;
class Desk : Form {
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; public uint pad1, pad2; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public KEYBDINPUT k; }
  [StructLayout(LayoutKind.Sequential)] struct GUI { public int size, flags; public IntPtr active, focus, capture, menu, move, caret; public int l, t, r, b; }
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] i, int size); [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint t, ref GUI g); [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr w); [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] static extern int GetWindowText(IntPtr w, StringBuilder b, int n); [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, IntPtr p); [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId(); [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool on); [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  readonly Dictionary<string, Control> at = new Dictionary<string, Control>(); SoundPlayer sound;
  Desk() {
    Text = "Halfpenny test desk"; Width = 700; Height = 500; StartPosition = FormStartPosition.Manual; Location = new Point(40, 40);
    var m = new MainMenu(); m.MenuItems.Add("&File", new[] { new MenuItem("&New") }); m.MenuItems.Add("&Edit", new[] { new MenuItem("&Undo") }); Menu = m;
    Put("text", new TextBox { Multiline = true, AcceptsReturn = true, Bounds = new Rectangle(10, 10, 660, 150) }); Put("rich", new RichTextBox { Bounds = new Rectangle(10, 170, 660, 120) }); Put("secret", new TextBox { UseSystemPasswordChar = true, Bounds = new Rectangle(10, 300, 300, 30) }); Put("button", new Button { Text = "A button", Bounds = new Rectangle(10, 340, 120, 40) });
    Shown += delegate { new Thread(Listen) { IsBackground = true }.Start(); };
  }
  void Put(string n, Control c) { at[n] = c; Controls.Add(c); }
  static void Key(int vk, bool up, int scan) { var i = new INPUT[1]; i[0].type = 1; i[0].k.vk = (ushort)vk; i[0].k.scan = (ushort)scan; i[0].k.flags = (up ? 2u : 0) | (vk == 0xA5 || vk == 0xA3 ? 1u : 0); SendInput(1, i, Marshal.SizeOf(typeof(INPUT))); }
  delegate bool Each(IntPtr w, IntPtr p); [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr p); [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w); [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadKeyboardLayout(string id, uint flags);
  void Front(IntPtr to) { var w = GetForegroundWindow(); uint a = GetWindowThreadProcessId(w, IntPtr.Zero), b = GetCurrentThreadId(); AttachThreadInput(b, a, true); SetForegroundWindow(to); if (to == Handle) Activate(); AttachThreadInput(b, a, false); }
  string Do(string[] a) {
    switch (a[0]) {
      case "focus": Front(Handle); at[a[1]].Focus(); return GetForegroundWindow() == Handle ? "ok" : "not in front";
      case "get": return at[a[1]].Text; case "set": at[a[1]].Text = a[2]; ((TextBoxBase)at[a[1]]).SelectionStart = 99999; return "ok";
      case "select": ((TextBoxBase)at[a[1]]).Select(int.Parse(a[2]), int.Parse(a[3])); return "ok";
      case "down": Key(Convert.ToInt32(a[1], 16), false, a.Length > 2 ? Convert.ToInt32(a[2], 16) : 0); return "ok"; case "up": Key(Convert.ToInt32(a[1], 16), true, a.Length > 2 ? Convert.ToInt32(a[2], 16) : 0); return "ok";
      case "isdown": return (GetAsyncKeyState(Convert.ToInt32(a[1], 16)) & 0x8000) != 0 ? "yes" : "no";
      case "mods": var held = ""; foreach (var k in new[] { 0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5, 0x5B, 0x5C }) if ((GetAsyncKeyState(k) & 0x8000) != 0) held += k.ToString("X") + " "; return held + "| " + GetForegroundWindow() + (GetForegroundWindow() == Handle ? " desk" : " other");
      case "menu": var g = new GUI(); g.size = Marshal.SizeOf(g); GetGUIThreadInfo(GetCurrentThreadId(), ref g); return (g.flags & 4) != 0 ? "open" : "closed";
      case "clip": return Clipboard.ContainsText() ? Clipboard.GetText() : "(nothing)";
      case "setclip": var d = new DataObject(); d.SetText(a[1]); d.SetText("{\\rtf1 " + a[1] + "}", TextDataFormat.Rtf); d.SetImage(new Bitmap(20, 10)); Clipboard.SetDataObject(d, true); return "ok";
      case "clipkinds": var o = Clipboard.GetDataObject(); return (o.GetDataPresent(DataFormats.UnicodeText) ? "text " : "") + (o.GetDataPresent(DataFormats.Rtf) ? "rich " : "") + (o.GetDataPresent(DataFormats.Bitmap) ? "picture" : "");
      case "layout": LoadKeyboardLayout(a[1], 1); return "ok";
      case "raise": IntPtr hit = IntPtr.Zero; EnumWindows((w, p) => { var q = new StringBuilder(500); GetWindowText(w, q, 500); if (IsWindowVisible(w) && q.ToString().StartsWith(a[1])) { hit = w; return false; } return true; }, IntPtr.Zero); if (hit != IntPtr.Zero) Front(hit); return hit != IntPtr.Zero && GetForegroundWindow() == hit ? "ok" : "no";
      case "title": var s = new StringBuilder(500); GetWindowText(GetForegroundWindow(), s, 500); return s.ToString();
      case "play": sound = new SoundPlayer(a[1]); sound.Load(); sound.Play(); return "ok"; case "quiet": if (sound != null) sound.Stop(); return "ok";
      case "picture": var r = Screen.PrimaryScreen.Bounds; using (var b = new Bitmap(r.Width, r.Height)) { using (var q = Graphics.FromImage(b)) q.CopyFromScreen(0, 0, 0, 0, b.Size); b.Save(a[1], ImageFormat.Png); } return "ok";
    }
    return "unknown";
  }
  void Listen() { var from = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)); var to = new StreamWriter(Console.OpenStandardOutput()) { AutoFlush = true }; string l; while ((l = from.ReadLine()) != null) { var a = l.Split('\t'); string r; try { r = (string)Invoke(new Func<string>(() => Do(a))); } catch (Exception e) { r = "error " + (e.InnerException ?? e).Message; } to.WriteLine(Convert.ToBase64String(Encoding.UTF8.GetBytes(r))); } Environment.Exit(0); }
  [STAThread] static void Main() { Application.EnableVisualStyles(); Application.Run(new Desk()); }
}
