// It stops when stdin closes, so it never outlives the app. With --sandbox it never touches the keyboard, the microphone,
// the clipboard or another app. Tests that can't have a computer to themselves use that.
#include "common.h"
#include <condition_variable>
#include <chrono>
#include <cstdio>
#include <deque>
#include <fcntl.h>
#include <io.h>
#include <iostream>
#include <thread>

bool sandbox = false;
namespace {
  /// Work of one kind, done one piece after another on a thread of its own.
  class Queue {
    std::deque<std::function<void()>> todo; std::mutex m; std::condition_variable c;
  public:
    explicit Queue(bool com = false) { std::thread([this, com] { if (com) CoInitializeEx(nullptr, COINIT_MULTITHREADED); for (;;) { std::function<void()> f; { std::unique_lock<std::mutex> l(m); c.wait(l, [this] { return !todo.empty(); }); f = std::move(todo.front()); todo.pop_front(); } f(); } }).detach(); }
    void add(std::function<void()> f) { { std::lock_guard<std::mutex> l(m); todo.push_back(std::move(f)); } c.notify_one(); }
    void wait(std::function<void()> f) { std::mutex d; std::condition_variable e; bool over = false; add([&] { f(); std::lock_guard<std::mutex> l(d); over = true; e.notify_one(); }); std::unique_lock<std::mutex> l(d); e.wait(l, [&] { return over; }); }
  };
  Queue *out, *speechQueue, *typeQueue, *fileQueue, *recordQueue;
  Speech speech;
  std::mutex stops; std::shared_ptr<Stop> spoken, file, part;
  std::shared_ptr<Stop> fresh(std::shared_ptr<Stop>& at) { auto s = std::make_shared<Stop>(); std::lock_guard<std::mutex> l(stops); at = s; return s; }
  void halt(std::shared_ptr<Stop>& at) { std::lock_guard<std::mutex> l(stops); if (at) at->on = true; }

  void reply(long long id, Out x) { if (id) emit(x.s("ev", "reply").i("id", id)); }
  Out ok(bool v) { Out o; o.yes("ok", v); return o; }
  Out no(const std::string& why) { Out o; o.yes("ok", false).s("why", why); return o; }
  Out told(const Heard& h) {
    if (!h.ok) return no(h.why);
    Out o; o.yes("ok", true).s("text", h.text).yes("silent", h.silent).n("sure", h.sure).n("noSpeech", h.noSpeech).i("audioMs", h.audioMs).i("ms", h.ms).n("peak", h.peak); return o;
  }
  void finish(std::shared_ptr<Sound> samples, const Json& c) {
    auto stop = fresh(spoken); std::string prompt = c.s("prompt"), save = c.s("save"); long long id = (long long)c.n("id");
    speechQueue->add([=] { if (!save.empty()) Recorder::write(*samples, save); reply(id, told(speech.transcribe(*samples, prompt, *stop))); });
    // Someone is waiting for this one, so a file that is being written down lets it go first and then does its part again.
    halt(part);
  }
  Out listen(const Json& c, std::shared_ptr<Stop> stop) {
    auto t = GetTickCount64(); SoundFile f(c.s("path")); if (!f.good) return no("format");
    std::string parts = "["; Sound s; bool any = false;
    while (!stop->on && f.next(s)) {
      Heard h;
      do { auto now = fresh(part); if (stop->on) break; speechQueue->wait([&] { if (now->on) { h = Heard(); h.why = "cancelled"; } else h = speech.transcribe(s, c.s("prompt"), *now); }); } while (!stop->on && h.why == "cancelled");
      if (stop->on) break; if (!h.ok) return no(h.why);
      Out p; p.s("text", h.text).n("noSpeech", h.noSpeech); parts += (any ? "," : "") + p.done(); any = true;
      double heard = double(f.read) / RATE; emit(Out().s("ev", "listened").n("part", f.seconds > 0 ? std::min(1.0, heard / f.seconds) : 0));
    }
    if (stop->on) return no("cancelled"); if (!f.read) return no("format");
    Out o; o.yes("ok", true).raw("parts", parts + "]").yes("damaged", f.damaged()).i("audioMs", f.read / 16).i("ms", (long long)(GetTickCount64() - t)); return o;
  }
  Out permissions() { Out o; o.s("mic", sandbox ? "test" : Recorder::status()).yes("keys", !sandbox).yes("watching", Keys::watching()); return o; }

  void handle(const Json& c) {
    long long id = (long long)c.n("id"); std::string cmd = c.s("cmd");
    if (cmd == "load") { std::string p = c.s("path"); speechQueue->add([=] { auto t = GetTickCount64(); bool good = speech.load(p); reply(id, ok(good).i("ms", (long long)(GetTickCount64() - t)).s("about", speech.about())); }); }
    else if (cmd == "unload") speechQueue->add([=] { speech.unload(); reply(id, ok(true)); });
    else if (cmd == "permissions") reply(id, permissions());
    else if (cmd == "keys") { Keys::set(c.s("dictate", "rightOption"), c.s("command"), c.n("on", 1) != 0); reply(id, ok(true).yes("watching", Keys::watching())); }
    // Browsers describe their fields only once somebody asks, so they are asked while the person is still speaking.
    else if (cmd == "active") { Keys::active(c.n("on") != 0); if (c.n("on") != 0 && !sandbox) typeQueue->add([] { Typist::warm(); }); }
    // Opening a microphone can take a moment, so it never holds up the other commands. Its own queue keeps the order.
    else if (cmd == "start") recordQueue->add([=] { std::string why = Recorder::start(); reply(id, why.empty() ? ok(true) : no(why)); });
    else if (cmd == "cancel") { halt(spoken); recordQueue->add([=] { Recorder::cancel(); reply(id, ok(true)); }); }
    // The last syllable is still on its way from the microphone when the key comes up.
    else if (cmd == "stop") recordQueue->add([=] { Sleep(150); finish(std::make_shared<Sound>(Recorder::stop()), c); });
    else if (cmd == "file") fileQueue->add([=] { SoundFile f(c.s("path")); if (!f.good) return reply(id, no("file")); auto all = std::make_shared<Sound>(); Sound s; while (f.next(s)) all->insert(all->end(), s.begin(), s.end()); finish(all, c); });
    else if (cmd == "listen") { auto s = fresh(file); fileQueue->add([=] { reply(id, listen(c, s)); }); }
    else if (cmd == "stop-listen") { halt(file); halt(part); }
    else if (cmd == "onscreen") reply(id, ok(true).yes("on", Typist::onscreen((HWND)(LONG_PTR)(long long)c.n("window"))));
    else if (cmd == "front") typeQueue->add([=] { reply(id, Typist::front()); });
    else if (cmd == "selection") typeQueue->add([=] { reply(id, Typist::selection()); });
    else if (cmd == "insert") { std::string s = c.s("text"); DWORD pid = (DWORD)c.n("pid"); typeQueue->add([=] { Typist::insert(s, pid, [=](Out o) { reply(id, o); }); }); }
    // Not on the typing queue, which is still waiting to give the clipboard back.
    else if (cmd == "return") { DWORD pid = (DWORD)c.n("pid"); std::thread([=] { Sleep(300); reply(id, ok(Typist::enter(pid))); }).detach(); }
    else if (cmd == "copy") { std::string s = c.s("text"); typeQueue->add([=] { reply(id, ok(Typist::copy(s))); }); }
    else if (cmd == "selftest") { std::string l = "["; bool any = false; for (auto& v : {selfTestKeys(), selfTestSound(), selfTestText(), selfTestType()}) for (auto& x : v) { l += (any ? "," : "") + quote(x); any = true; } reply(id, Out().raw("failures", l + "]")); }
    else reply(id, no("unknown"));
  }
}
void emit(const Out& x) { std::string line = x.done() + "\n"; out->add([line] { fwrite(line.data(), 1, line.size(), stdout); fflush(stdout); }); }

int main(int argc, char** argv) {
  for (int i = 1; i < argc; i++) if (std::string(argv[i]) == "--sandbox") sandbox = true;
  _setmode(_fileno(stdout), _O_BINARY); _setmode(_fileno(stdin), _O_BINARY);
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2); SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
  // Somebody is waiting for the text. Windows would otherwise slow down a program without a window, and other programs could hold it up.
  SetPriorityClass(GetCurrentProcess(), ABOVE_NORMAL_PRIORITY_CLASS);
  PROCESS_POWER_THROTTLING_STATE full{PROCESS_POWER_THROTTLING_CURRENT_VERSION, PROCESS_POWER_THROTTLING_EXECUTION_SPEED, 0}; SetProcessInformation(GetCurrentProcess(), ProcessPowerThrottling, &full, sizeof full);
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  out = new Queue; speechQueue = new Queue; typeQueue = new Queue(true); fileQueue = new Queue(true); recordQueue = new Queue(true);
  if (!sandbox) Keys::start();
  emit(Out().s("ev", "ready").yes("sandbox", sandbox));
  std::thread([] { std::string last; for (;;) { Sleep(last.empty() ? 200 : 1500); Keys::check(); Out p = permissions(); if (p.done() != last) { last = p.done(); emit(p.s("ev", "permissions")); } } }).detach();
  std::string line;
  while (std::getline(std::cin, line)) { if (!line.empty() && line.back() == '\r') line.pop_back(); Json c; if (Json::parse(line, c)) handle(c); }
  TerminateProcess(GetCurrentProcess(), 0);
}
