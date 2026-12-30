// The Windows helper beside the app: the same commands and events as native/main.swift, one JSON object per line.
#pragma once
#ifndef NOMINMAX
#define NOMINMAX
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <objbase.h>
#include <oleauto.h>
#include <algorithm>
#include <atomic>
#include <functional>
#include <cstring>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

/// One flat JSON object. Commands from the app never contain anything nested.
struct Json {
  std::map<std::string, std::string> text; std::map<std::string, double> number;
  std::string s(const char* k, const char* other = "") const { auto i = text.find(k); return i == text.end() ? other : i->second; }
  double n(const char* k, double other = 0) const { auto i = number.find(k); return i == number.end() ? other : i->second; }
  static bool parse(const std::string& line, Json& out);
};
/// Builds one JSON object, a field at a time.
struct Out {
  std::string b = "{"; bool first = true;
  Out& key(const char* k); Out& s(const char* k, const std::string& v); Out& n(const char* k, double v); Out& i(const char* k, long long v); Out& yes(const char* k, bool v); Out& raw(const char* k, const std::string& v);
  std::string done() const { return b + "}"; }
};
std::string quote(const std::string& s);
std::wstring wide(const std::string& s);
std::string narrow(const std::wstring& s);

/// Puts one line in the queue for the app. It never waits, so the keyboard can't be held up by a slow reader.
void emit(const Out& x);
extern bool sandbox;

struct Stop { std::atomic<bool> on{false}; };
using Sound = std::vector<float>;
constexpr int RATE = 16000;

struct Heard { bool ok = false; std::string why, text; bool silent = false; double sure = 0, noSpeech = 0; int audioMs = 0, ms = 0; float peak = 0; };
class Speech {
  void* ctx = nullptr;
  bool run(const Sound& s, const std::string& prompt, Stop& stop, Heard& h);
public:
  bool library(); bool load(const std::string& path); void unload(); Heard transcribe(const Sound& s, const std::string& prompt, Stop& stop);
  std::string about();
};

namespace Recorder { std::string status(); std::string start(); Sound stop(); void cancel(); bool write(const Sound& s, const std::string& path); }

/// Reads the sound in an audio or video file a little at a time, as 16 kHz single-channel samples.
class SoundFile {
  struct Track; std::vector<std::unique_ptr<Track>> tracks; Sound held; bool ended = false, failed = false; bool more();
public:
  double seconds = 0; long long read = 0; bool good = false;
  explicit SoundFile(const std::string& path); ~SoundFile();
  bool next(Sound& out); bool damaged() const { return failed && double(read) / RATE < seconds * 0.97 - 1; }
  static size_t pause(const Sound& s);
};

namespace Keys {
  void start(); void set(const std::string& dictate, const std::string& command, bool on); void active(bool on); bool watching(); void check();
  /// Marks keys this program presses itself, so it doesn't answer to them.
  constexpr ULONG_PTR OURS = 0x48504E59;
}
namespace Typist {
  Out front(); void insert(const std::string& text, DWORD pid, std::function<void(Out)> done); Out selection(); bool enter(DWORD pid); bool copy(const std::string& s); bool onscreen(HWND w); void warm();
}
std::vector<std::string> selfTestKeys(); std::vector<std::string> selfTestSound(); std::vector<std::string> selfTestText(); std::vector<std::string> selfTestType();
