// Watches for the dictation keys everywhere in Windows, with a low-level keyboard hook on a thread of its own.
#include "common.h"
#include <thread>

namespace {
  constexpr UINT MASK = WM_APP + 1, RENEW = WM_APP + 2; constexpr BYTE NOTHING = 0xE8; // a key code no keyboard has
  int vkOf(const std::string& n) { return n == "rightOption" ? VK_RMENU : n == "rightControl" ? VK_RCONTROL : n == "leftControl" ? VK_LCONTROL : n == "rightShift" ? VK_RSHIFT : n == "rightCommand" ? VK_RWIN : 0; }
  const int MODS[] = {VK_LSHIFT, VK_RSHIFT, VK_LCONTROL, VK_RCONTROL, VK_LMENU, VK_RMENU, VK_LWIN, VK_RWIN};

  struct Watcher {
    std::atomic<int> dictate{VK_RMENU}, command{VK_RCONTROL}; std::atomic<bool> enabled{false};
    std::mutex m; bool active = false, typed = false, fake = false; int held = 0, eatUp = 0;
    std::function<bool(int)> isDown = [](int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; };
    std::function<void(Out)> tell = [](Out o) { emit(o); };
    std::function<void()> mask = [] {}, maskNow = [] {};

    void say(const char* key, double t, int down = -1) { Out o; o.s("ev", "key").s("key", key); if (down >= 0) o.yes("down", down == 1); o.i("t", (long long)t); tell(o); }
    void setActive(bool on) { std::lock_guard<std::mutex> l(m); if (on != active) typed = false; active = on; }
    bool others(int but) { for (int v : MODS) if (v != but && !(v == VK_LCONTROL && fake) && isDown(v)) return true; return false; }
    void release(double t) { if (!held) return; int h = held; held = 0; say(h == dictate ? "dictate" : "command", t, 0); }

    /// Returns true when the key should go no further. A key that is already down when it goes down again is repeating.
    bool see(int vk, DWORD scan, bool up, double t) {
      std::lock_guard<std::mutex> l(m);
      // Keyboards with an AltGr key press a left Ctrl that nobody touched just before it.
      if (vk == VK_LCONTROL && (scan & 0x200)) { fake = !up; return false; }
      bool mod = false; for (int v : MODS) mod = mod || v == vk;
      if (vk == dictate || vk == command) {
        const char* which = vk == dictate ? "dictate" : "command";
        if (up) { if (held == vk) { if (vk == VK_RMENU || vk == VK_RWIN) maskNow(); release(t); } return false; }
        if (held == vk) return true; // repeats would only make the app in front open its menus
        if (held) { say("other", t); return false; }
        if (isDown(vk) || others(vk)) return false;
        held = vk; typed = false; say(which, t, 1); if (vk == VK_RMENU || vk == VK_RWIN) mask(); return false;
      }
      if (up) { if (vk == eatUp) { eatUp = 0; return true; } return false; }
      bool repeated = vk == eatUp || isDown(vk);
      if (mod) { if (held && !repeated) say("other", t); return false; }
      if (vk == VK_ESCAPE && active) { if (!repeated) say("escape", t); eatUp = vk; return true; }
      if (vk == VK_SPACE && held && held == dictate && active) { if (!repeated) say("space", t); eatUp = vk; return true; }
      // Return ends a recording that needs no holding, and waits for the text while it is being written. With Shift and the like it is left alone.
      if (vk == VK_RETURN && active && !held && !typed && !others(0)) { if (!repeated) say("return", t); eatUp = vk; return true; }
      if (active) typed = true; if (held && !repeated) say("other", t); return false;
    }
    /// The screen can be locked, or a window of an administrator's program come forward, with the key still down. Then nobody says it came up.
    void check() {
      int h; { std::lock_guard<std::mutex> l(m); h = held; } if (!h || isDown(h)) return; Sleep(60);
      std::lock_guard<std::mutex> l(m); if (held == h && !isDown(h)) release(double(GetTickCount64()));
    }
  };
  Watcher& watcher() { static Watcher* w = new Watcher; return *w; }
  std::atomic<HHOOK> hook{nullptr}; std::atomic<DWORD> thread{0};

  LRESULT CALLBACK hooked(int code, WPARAM w, LPARAM l) {
    if (code == HC_ACTION) { auto k = (const KBDLLHOOKSTRUCT*)l; if (k->dwExtraInfo != Keys::OURS && k->vkCode != VK_PACKET && watcher().see((int)k->vkCode, k->scanCode, (k->flags & LLKHF_UP) != 0, double(GetTickCount64()))) return 1; }
    return CallNextHookEx(nullptr, code, w, l);
  }
  // Alt pressed and released with nothing in between opens the menus of the app in front. A key that means nothing prevents that.
  void pressNothing() { INPUT i[2]{}; for (int k = 0; k < 2; k++) { i[k].type = INPUT_KEYBOARD; i[k].ki.wVk = NOTHING; i[k].ki.dwExtraInfo = Keys::OURS; i[k].ki.dwFlags = k ? KEYEVENTF_KEYUP : 0; } SendInput(2, i, sizeof(INPUT)); }
  void renew() { HHOOK old = hook, now = watcher().enabled ? SetWindowsHookExW(WH_KEYBOARD_LL, hooked, GetModuleHandleW(nullptr), 0) : nullptr; hook = now; if (old) UnhookWindowsHookEx(old); }
}
void Keys::start() {
  HANDLE up = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  std::thread([up] {
    MSG m; PeekMessageW(&m, nullptr, 0, 0, PM_NOREMOVE); thread = GetCurrentThreadId(); SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_TIME_CRITICAL); SetEvent(up);
    watcher().mask = [] { PostThreadMessageW(thread, MASK, 0, 0); };
    // The one above can overtake the press of Alt itself. This one goes in just before Alt is let go, while the hook still holds that back.
    watcher().maskNow = pressNothing;
    // Windows quietly drops a hook that once answered too slowly, for example while the computer was waking up. So it is put back regularly.
    SetTimer(nullptr, 0, 20000, nullptr);
    while (GetMessageW(&m, nullptr, 0, 0) > 0) {
      if (m.message == RENEW) renew();
      else if (m.message == WM_TIMER) { bool busy; { std::lock_guard<std::mutex> l(watcher().m); busy = watcher().held || watcher().active || watcher().eatUp; } if (!busy) renew(); }
      else if (m.message == MASK) pressNothing();
    }
  }).detach();
  WaitForSingleObject(up, INFINITE); CloseHandle(up);
}
void Keys::set(const std::string& dictate, const std::string& command, bool on) {
  auto& w = watcher(); { std::lock_guard<std::mutex> l(w.m); w.held = 0; w.eatUp = 0; } w.dictate = vkOf(dictate); w.command = vkOf(command); w.enabled = on && !sandbox; if (sandbox || !thread) return;
  PostThreadMessageW(thread, RENEW, 0, 0); for (int i = 0; i < 100 && (hook != nullptr) != on; i++) Sleep(5);
}
void Keys::active(bool on) { watcher().setActive(on); }
bool Keys::watching() { return hook != nullptr; }
void Keys::check() { if (!sandbox) watcher().check(); }

std::vector<std::string> selfTestKeys() {
  std::vector<std::string> bad; std::string got; Watcher k; bool down[256]{}; int masks = 0;
  k.isDown = [&](int v) { return down[v]; }; k.mask = k.maskNow = [&] { masks++; };
  k.tell = [&](Out o) { Json j; Json::parse(o.done(), j); got += (got.empty() ? "" : " ") + j.s("key") + (j.number.count("down") ? (j.n("down") ? "+" : "-") : ""); };
  auto press = [&](int v, DWORD scan = 0) { bool ate = k.see(v, scan, false, 0); if (!ate) down[v] = true; return ate; };
  auto lift = [&](int v, DWORD scan = 0) { bool ate = k.see(v, scan, true, 0); down[v] = false; return ate; };
  auto check = [&](const std::string& name, const std::string& want) { if (got != want) bad.push_back(name + ": " + got); got.clear(); };
  press(VK_RMENU); if (!press(VK_RMENU)) bad.push_back("repeat passed on"); lift(VK_RMENU); check("hold", "dictate+ dictate-"); if (masks != 2) bad.push_back("menus not kept closed");
  press(VK_LMENU); lift(VK_LMENU); check("left alt", "");
  press(VK_LCONTROL, 0x21D); press(VK_RMENU); lift(VK_LCONTROL, 0x21D); lift(VK_RMENU); check("AltGr keyboard", "dictate+ dictate-");
  press(VK_LCONTROL, 0x21D); press(VK_RMENU); press('Q'); lift('Q'); lift(VK_LCONTROL, 0x21D); lift(VK_RMENU); check("AltGr letter", "dictate+ other dictate-");
  press(VK_LCONTROL, 0x1D); press(VK_RMENU); lift(VK_RMENU); lift(VK_LCONTROL, 0x1D); check("with ctrl", "");
  press(VK_LSHIFT); press(VK_RMENU); lift(VK_RMENU); lift(VK_LSHIFT); check("with shift", "");
  press(VK_RCONTROL); press('C'); lift('C'); lift(VK_RCONTROL); check("ordinary shortcut", "command+ other command-");
  if (press(VK_ESCAPE)) bad.push_back("escape taken while idle"); lift(VK_ESCAPE);
  k.setActive(true); if (!press(VK_ESCAPE) || !press(VK_ESCAPE) || !lift(VK_ESCAPE) || lift(VK_ESCAPE)) bad.push_back("escape not taken once"); check("escape", "escape");
  press(VK_RMENU); if (!press(VK_SPACE)) bad.push_back("space not taken"); lift(VK_SPACE); if (press('E')) bad.push_back("letter taken"); lift('E'); check("space, letter", "dictate+ space other");
  if (press(VK_RETURN)) bad.push_back("return taken while held"); lift(VK_RETURN); lift(VK_RMENU); got.clear();
  k.setActive(false); k.setActive(true); press('A'); lift('A'); if (press(VK_RETURN)) bad.push_back("return taken after typing"); lift(VK_RETURN); got.clear();
  press(VK_RMENU); lift(VK_RMENU); got.clear(); press(VK_LSHIFT); if (press(VK_RETURN)) bad.push_back("shift return taken"); lift(VK_RETURN); lift(VK_LSHIFT); got.clear();
  k.setActive(false); k.setActive(true); if (!press(VK_RETURN) || !press(VK_RETURN) || !lift(VK_RETURN)) bad.push_back("return not taken"); k.setActive(false); if (press(VK_RETURN)) bad.push_back("return taken while idle"); lift(VK_RETURN); check("return", "return");
  press(VK_RMENU); down[VK_RMENU] = false; k.check(); check("key lost while held", "dictate+ dictate-");
  return bad;
}
