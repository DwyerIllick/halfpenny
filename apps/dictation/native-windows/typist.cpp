// Puts text where the cursor is, by pasting, and gives the clipboard back afterwards.
#include "common.h"
#include <dwmapi.h>
#include <thread>
#include <uiautomation.h>
#include <wrl/client.h>
using Microsoft::WRL::ComPtr;

namespace {
  // ---------- the app in front ----------
  DWORD pidOf(HWND w) { DWORD p = 0; GetWindowThreadProcessId(w, &p); return p; }
  std::wstring file(DWORD pid) { std::wstring r; HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid); if (!h) return r; wchar_t p[2048]; DWORD n = 2048; if (QueryFullProcessImageNameW(h, 0, p, &n)) r.assign(p, n); CloseHandle(h); return r; }
  std::wstring leaf(const std::wstring& p) { size_t i = p.find_last_of(L'\\'); return i == std::wstring::npos ? p : p.substr(i + 1); }
  /// Apps from the Microsoft Store are shown inside a frame that belongs to another program.
  DWORD appPid(HWND w) {
    DWORD pid = pidOf(w); if (_wcsicmp(leaf(file(pid)).c_str(), L"ApplicationFrameHost.exe")) return pid; struct Look { DWORD frame, found; } x{pid, 0};
    EnumChildWindows(w, [](HWND c, LPARAM p) -> BOOL { auto x = (Look*)p; DWORD q = pidOf(c); if (q && q != x->frame) { x->found = q; return FALSE; } return TRUE; }, (LPARAM)&x); return x.found ? x.found : pid;
  }
  std::wstring named(const std::wstring& path) {
    DWORD z, n = GetFileVersionInfoSizeW(path.c_str(), &z); std::vector<char> b(n); struct Lang { WORD l, c; } *lang; UINT k; std::wstring r;
    if (n && GetFileVersionInfoW(path.c_str(), 0, n, b.data()) && VerQueryValueW(b.data(), L"\\VarFileInfo\\Translation", (void**)&lang, &k) && k >= sizeof(Lang)) { wchar_t q[80]; swprintf(q, 80, L"\\StringFileInfo\\%04x%04x\\FileDescription", lang->l, lang->c); wchar_t* v; if (VerQueryValueW(b.data(), q, (void**)&v, &k) && k > 1) r = v; }
    if (r.empty()) { r = leaf(path); if (r.size() > 4) r.resize(r.size() - 4); } return r;
  }
  DWORD level(HANDLE process, bool& known) { // how much Windows trusts a program
    HANDLE t; known = false; if (!OpenProcessToken(process, TOKEN_QUERY, &t)) return 0; char b[128]; DWORD n = 0, r = 0; if (GetTokenInformation(t, TokenIntegrityLevel, b, sizeof b, &n)) { auto s = ((TOKEN_MANDATORY_LABEL*)b)->Label.Sid; r = *GetSidSubAuthority(s, *GetSidSubAuthorityCount(s) - 1); known = true; } CloseHandle(t); return r;
  }
  /// Windows doesn't let an ordinary program type into one that runs as administrator, and says nothing about it.
  bool outOfReach(DWORD pid) {
    bool k; DWORD mine = level(GetCurrentProcess(), k); if (!k || mine >= SECURITY_MANDATORY_HIGH_RID) return false; HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid); if (!h) return GetLastError() == ERROR_ACCESS_DENIED;
    DWORD theirs = level(h, k); CloseHandle(h); return !k || theirs > mine;
  }
  bool oneOf(const std::wstring& s, std::initializer_list<const wchar_t*> l) { for (auto x : l) if (!_wcsicmp(s.c_str(), x)) return true; return false; }
  bool terminal(const std::wstring& exe) { return oneOf(exe, {L"WindowsTerminal.exe", L"wt.exe", L"cmd.exe", L"powershell.exe", L"pwsh.exe", L"conhost.exe", L"OpenConsole.exe", L"mintty.exe", L"putty.exe", L"alacritty.exe", L"wezterm-gui.exe"}); }

  // ---------- the place the cursor is in ----------
  ComPtr<IUIAutomation> ui() { static ComPtr<IUIAutomation> u = [] { ComPtr<IUIAutomation> a; ComPtr<IUIAutomation2> b; if (FAILED(CoCreateInstance(__uuidof(CUIAutomation8), nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&a)))) CoCreateInstance(__uuidof(CUIAutomation), nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&a)); if (a && SUCCEEDED(a.As(&b))) { b->put_ConnectionTimeout(400); b->put_TransactionTimeout(400); } return a; }(); return u; }
  enum Kind { Secure, Text, Nowhere, Unknown };
  struct Place { Kind kind = Unknown; ComPtr<IUIAutomationTextRange> at; };
  Place place() {
    Place p; auto u = ui(); ComPtr<IUIAutomationElement> e; if (!u || FAILED(u->GetFocusedElement(&e)) || !e) return p;
    BOOL secret = FALSE; if (SUCCEEDED(e->get_CurrentIsPassword(&secret)) && secret) { p.kind = Secure; return p; }
    // The old kind of password box says so in its style, even when the rest of the program says nothing.
    GUITHREADINFO g{sizeof g}; if (GetGUIThreadInfo(GetWindowThreadProcessId(GetForegroundWindow(), nullptr), &g) && g.hwndFocus) { wchar_t c[32] = L""; GetClassNameW(g.hwndFocus, c, 32); if (!_wcsicmp(c, L"Edit") && (GetWindowLongW(g.hwndFocus, GWL_STYLE) & ES_PASSWORD)) { p.kind = Secure; return p; } }
    CONTROLTYPEID t = 0; e->get_CurrentControlType(&t); ComPtr<IUIAutomationTextPattern> tp; e->GetCurrentPatternAs(UIA_TextPatternId, IID_PPV_ARGS(&tp));
    if (tp) { ComPtr<IUIAutomationTextRangeArray> a; int n = 0; if (SUCCEEDED(tp->GetSelection(&a)) && a && SUCCEEDED(a->get_Length(&n)) && n > 0) a->GetElement(0, &p.at); }
    if (t == UIA_EditControlTypeId || t == UIA_ComboBoxControlTypeId || p.at) p.kind = Text;
    // These never take text. Anything else might, so pasting is still tried.
    else for (CONTROLTYPEID x : {UIA_ButtonControlTypeId, UIA_ListControlTypeId, UIA_ListItemControlTypeId, UIA_TreeControlTypeId, UIA_TreeItemControlTypeId, UIA_ImageControlTypeId, UIA_MenuControlTypeId, UIA_MenuItemControlTypeId, UIA_SliderControlTypeId, UIA_CheckBoxControlTypeId, UIA_RadioButtonControlTypeId, UIA_TabItemControlTypeId}) if (t == x) p.kind = Nowhere;
    return p;
  }
  std::wstring words(IUIAutomationTextRange* r, int most) { BSTR b = nullptr; std::wstring s; if (r && SUCCEEDED(r->GetText(most, &b)) && b) { s.assign(b, SysStringLen(b)); SysFreeString(b); } return s; }
  /// The single letter before the cursor, if the app shares it.
  wchar_t before(const Place& p) {
    ComPtr<IUIAutomationTextRange> r; int moved = 0; if (!p.at || FAILED(p.at->Clone(&r))) return 0;
    if (FAILED(r->MoveEndpointByRange(TextPatternRangeEndpoint_End, r.Get(), TextPatternRangeEndpoint_Start)) || FAILED(r->MoveEndpointByUnit(TextPatternRangeEndpoint_Start, TextUnit_Character, -1, &moved)) || !moved) return 0;
    auto s = words(r.Get(), 4); return s.empty() ? 0 : s.back();
  }
  /// Ordinary Windows text boxes answer this directly, also when they don't describe their text in the newer way.
  wchar_t beforeInBox() {
    GUITHREADINFO g{sizeof g}; if (!GetGUIThreadInfo(GetWindowThreadProcessId(GetForegroundWindow(), nullptr), &g) || !g.hwndFocus) return 0;
    wchar_t c[128] = L""; GetClassNameW(g.hwndFocus, c, 128); _wcslwr_s(c); if (!wcsstr(c, L"edit") || wcsstr(c, L"rich")) return 0;
    DWORD_PTR sel = 0, n = 0; if (!SendMessageTimeoutW(g.hwndFocus, EM_GETSEL, 0, 0, SMTO_ABORTIFHUNG, 200, &sel) || (DWORD)sel == 0xFFFFFFFF) return 0;
    size_t at = LOWORD(sel); if (!at) return 0; std::wstring b(at + 1, L'\0'); // reads only up to the cursor
    if (!SendMessageTimeoutW(g.hwndFocus, WM_GETTEXT, at + 1, (LPARAM)b.data(), SMTO_ABORTIFHUNG, 200, &n) || n < at) return 0; return b[at - 1];
  }
  bool needsSpace(wchar_t c, const std::wstring& t) { if (!c || t.empty()) return false; return (IsCharAlphaNumericW(c) || wcschr(L".,!?;:)\u201D\"'\u2019%", c)) && (IsCharAlphaNumericW(t[0]) || wcschr(L"\"\u201C($", t[0])); }

  // ---------- the clipboard ----------
  /// The clipboard wants an owner that answers, so there is a hidden window that does nothing else.
  HWND owner() {
    static HWND w = [] { HANDLE up = CreateEventW(nullptr, TRUE, FALSE, nullptr); static HWND h; std::thread([up] { h = CreateWindowExW(0, L"STATIC", L"", 0, 0, 0, 0, 0, HWND_MESSAGE, nullptr, nullptr, nullptr); SetEvent(up); MSG m; while (GetMessageW(&m, nullptr, 0, 0) > 0) DispatchMessageW(&m); }).detach(); WaitForSingleObject(up, INFINITE); CloseHandle(up); return h; }(); return w;
  }
  struct Board { bool open = false; Board() { HWND w = owner(); for (int i = 0; i < 40 && !(open = OpenClipboard(w) != 0); i++) Sleep(10); } ~Board() { if (open) CloseClipboard(); } };
  using Kept = std::vector<std::pair<UINT, std::vector<char>>>;
  bool plain(UINT f) { return f && f != CF_BITMAP && f != CF_PALETTE && f != CF_METAFILEPICT && f != CF_ENHMETAFILE && f != CF_OWNERDISPLAY && !(f >= CF_DSPTEXT && f <= CF_DSPENHMETAFILE) && !(f >= CF_PRIVATEFIRST && f <= CF_GDIOBJLAST); }
  void put(UINT f, const void* p, size_t n) { HGLOBAL h = GlobalAlloc(GMEM_MOVEABLE, n ? n : 1); if (!h) return; if (n) { memcpy(GlobalLock(h), p, n); GlobalUnlock(h); } if (!SetClipboardData(f, h)) GlobalFree(h); }
  /// Marked as passing through, so clipboard history and programs that keep it leave it out.
  void quiet() { DWORD no = 0; for (auto n : {L"ExcludeClipboardContentFromMonitorProcessing", L"CanIncludeInClipboardHistory", L"CanUploadToCloudClipboard", L"Clipboard Viewer Ignore"}) put(RegisterClipboardFormatW(n), &no, sizeof no); }
  Kept keep() { Kept k; Board b; if (!b.open) return k; for (UINT f = 0; (f = EnumClipboardFormats(f)) != 0;) { if (!plain(f)) continue; HANDLE h = GetClipboardData(f); size_t n = h ? GlobalSize(h) : 0; if (!n) continue; if (auto p = (const char*)GlobalLock(h)) { k.push_back({f, std::vector<char>(p, p + n)}); GlobalUnlock(h); } } return k; }
  std::wstring lines(const std::wstring& s) { std::wstring o; for (size_t i = 0; i < s.size(); i++) { if (s[i] == L'\n' && (!i || s[i - 1] != L'\r')) o += L'\r'; o += s[i]; } return o; }
  bool lend(const std::wstring& s, bool passing = true) { Board b; if (!b.open || !EmptyClipboard()) return false; auto t = lines(s); put(CF_UNICODETEXT, t.c_str(), (t.size() + 1) * sizeof(wchar_t)); bool good = IsClipboardFormatAvailable(CF_UNICODETEXT) != 0; if (passing) quiet(); return good; }
  /// If something else was copied in the meantime, that newer copy wins.
  void giveBack(const Kept& k) { if (GetClipboardOwner() != owner()) return; Board b; if (!b.open || GetClipboardOwner() != owner()) return; EmptyClipboard(); for (auto& x : k) put(x.first, x.second.data(), x.second.size()); if (!k.empty()) quiet(); }
  std::wstring read() { Board b; std::wstring s; if (!b.open) return s; if (HANDLE h = GetClipboardData(CF_UNICODETEXT)) if (auto p = (const wchar_t*)GlobalLock(h)) { s.assign(p, wcsnlen(p, GlobalSize(h) / 2)); GlobalUnlock(h); } return s; }

  // ---------- pressing keys ----------
  void waitForKeysUp() { for (int i = 0; i < 50; i++) { bool any = false; for (int v : {VK_SHIFT, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN}) any = any || (GetAsyncKeyState(v) & 0x8000); if (!any) return; Sleep(10); } }
  bool press(std::initializer_list<int> keys) {
    HKL l = GetKeyboardLayout(GetWindowThreadProcessId(GetForegroundWindow(), nullptr)); std::vector<int> k(keys); std::vector<INPUT> in;
    auto add = [&](int v, bool up) { INPUT i{}; i.type = INPUT_KEYBOARD; i.ki.wVk = (WORD)v; i.ki.wScan = (WORD)MapVirtualKeyExW(v, MAPVK_VK_TO_VSC, l); i.ki.dwFlags = (up ? KEYEVENTF_KEYUP : 0) | (v == VK_INSERT ? KEYEVENTF_EXTENDEDKEY : 0); i.ki.dwExtraInfo = Keys::OURS; in.push_back(i); };
    for (int v : k) add(v, false); for (size_t i = k.size(); i--;) add(k[i], true); return SendInput((UINT)in.size(), in.data(), sizeof(INPUT)) == in.size();
  }
  Out no(const char* why) { Out o; o.yes("ok", false).s("why", why); return o; }
}

Out Typist::front() {
  Out o; HWND w = sandbox ? nullptr : GetForegroundWindow(); if (!w) return o.s("name", "").s("bundle", "").i("pid", 0).s("title", "");
  // The window title tells web mail from web chat. The app uses it for that and does not keep it.
  DWORD pid = appPid(w); auto p = file(pid); wchar_t t[512] = L""; GetWindowTextW(w, t, 512); return o.s("name", narrow(named(p))).s("bundle", narrow(leaf(p))).i("pid", pid).s("title", narrow(t));
}
void Typist::warm() { place(); }
bool Typist::copy(const std::string& s) { return sandbox || lend(wide(s), false); }
void Typist::insert(const std::string& text, DWORD pid, std::function<void(Out)> done) {
  if (sandbox) return done(Out().s("result", "inserted").s("text", text)); std::wstring s = wide(text);
  auto fallBack = [&](const char* why) { done(Out().s("result", lend(s, false) ? "copied" : "failed").s("why", why)); };
  HWND w = GetForegroundWindow(); DWORD now = w ? appPid(w) : 0; if (!w || (pid && now != pid)) return fallBack("moved"); if (outOfReach(now)) return fallBack("elevated");
  Place p = place(); if (p.kind == Secure) return done(Out().s("result", "secure")); if (p.kind == Nowhere) return fallBack("nowhere"); if (p.kind == Text) { wchar_t c = before(p); if (needsSpace(c ? c : beforeInBox(), s)) s = L" " + s; }
  waitForKeysUp(); Kept kept = keep(); if (!lend(s)) return done(Out().s("result", "failed").s("why", "clipboard"));
  bool old = oneOf(leaf(file(now)), {L"putty.exe", L"mintty.exe"}); // these two paste only with Shift and Insert
  if (!(old ? press({VK_SHIFT, VK_INSERT}) : press({VK_CONTROL, 'V'}))) { giveBack(kept); return fallBack("keys"); }
  done(Out().s("result", "inserted"));
  // The app in front needs a moment to read the clipboard before the old contents go back.
  Sleep(800); giveBack(kept);
}
Out Typist::selection() {
  if (sandbox) return no("sandbox"); HWND w = GetForegroundWindow(); DWORD now = w ? appPid(w) : 0; if (!w) return no("nowhere"); Place p = place(); if (p.kind == Secure) return no("secure");
  auto s = words(p.at.Get(), 20000); Out o; o.yes("ok", true); if (!s.empty()) return o.s("text", narrow(s));
  // In a terminal, Ctrl and C would stop whatever is running, so it is never pressed there.
  if (outOfReach(now) || terminal(leaf(file(now)))) return o.s("text", "");
  // Some apps don't describe their selection, so copy it and give the clipboard back.
  waitForKeysUp(); Kept kept = keep(); if (!lend(L"")) return o.s("text", ""); DWORD mark = GetClipboardSequenceNumber(); press({VK_CONTROL, 'C'});
  for (int i = 0; i < 50 && GetClipboardOwner() == owner() && GetClipboardSequenceNumber() == mark; i++) Sleep(10); Sleep(20);
  s = GetClipboardSequenceNumber() == mark ? L"" : read(); { Board b; if (b.open) { EmptyClipboard(); for (auto& x : kept) put(x.first, x.second.data(), x.second.size()); if (!kept.empty()) quiet(); } } return o.s("text", narrow(s));
}
/// Presses Return for the person, only in the app that has just been given the text.
bool Typist::enter(DWORD pid) { if (sandbox) return true; HWND w = GetForegroundWindow(); if (!w || !pid || appPid(w) != pid) return false; waitForKeysUp(); return press({VK_RETURN}); }
/// Whether Windows is really drawing a window: visible, not hidden by the system, and still above the others.
bool Typist::onscreen(HWND w) { DWORD hidden = 0; if (!IsWindow(w) || !IsWindowVisible(w) || IsIconic(w)) return false; if (SUCCEEDED(DwmGetWindowAttribute(w, DWMWA_CLOAKED, &hidden, sizeof hidden)) && hidden) return false; return (GetWindowLongW(w, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0; }

std::vector<std::string> selfTestType() {
  std::vector<std::string> bad; struct T { wchar_t c; const wchar_t* t; bool want; };
  for (auto x : {T{L'a', L"Hello", true}, T{L'.', L"Hello", true}, T{L' ', L"Hello", false}, T{L'(', L"Hello", false}, T{L'a', L", then", false}, T{L'\n', L"Hello", false}, T{0, L"Hello", false}}) if (needsSpace(x.c, x.t) != x.want) bad.push_back("space after " + narrow(std::wstring(1, x.c)));
  if (lines(L"a\nb\r\nc") != L"a\r\nb\r\nc") bad.push_back("line ends"); if (sandbox) return bad;
  // There is only one clipboard on Windows, so this part runs only where the computer belongs to the test.
  UINT rich = RegisterClipboardFormatW(L"Rich Text Format"); { Board b; EmptyClipboard(); put(CF_UNICODETEXT, L"old", 8); put(rich, "{\\rtf1 hi}", 11); }
  Kept k = keep(); if (!lend(L"new\nline") || read() != L"new\r\nline") bad.push_back("text not placed"); giveBack(k); if (read() != L"old") bad.push_back("clipboard not given back"); { Board b; if (!IsClipboardFormatAvailable(rich)) bad.push_back("rich text not given back"); }
  k = keep(); lend(L"new"); { for (int i = 0; i < 40 && !OpenClipboard(nullptr); i++) Sleep(10); EmptyClipboard(); put(CF_UNICODETEXT, L"user copied", 24); CloseClipboard(); } giveBack(k); if (read() != L"user copied") bad.push_back("newer copy lost");
  { Board b; EmptyClipboard(); } k = keep(); lend(L"x"); giveBack(k); if (!read().empty()) bad.push_back("empty clipboard not left empty"); return bad;
}
