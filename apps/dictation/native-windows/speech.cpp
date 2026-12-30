// The speech model, through whisper.cpp's own prebuilt library. ggml picks the part made for this processor by itself.
#include "common.h"
#include "whisper.h"
#include <algorithm>
#include <cmath>
#include <thread>

namespace {
  template <class F> bool find(HMODULE m, const char* n, F& f) { f = reinterpret_cast<F>(GetProcAddress(m, n)); return f != nullptr; }
#define USE(name) decltype(&::name) name = nullptr
  struct Lib {
    USE(whisper_log_set); USE(whisper_free); USE(whisper_context_default_params); USE(whisper_init_from_file_with_params); USE(whisper_full_default_params); USE(whisper_full);
    USE(whisper_full_n_segments); USE(whisper_full_get_segment_text); USE(whisper_full_get_segment_no_speech_prob); USE(whisper_full_n_tokens); USE(whisper_full_get_token_p); USE(whisper_print_system_info);
    bool ready = false;
  } w;
  std::wstring folder() { wchar_t p[MAX_PATH * 4]; DWORD n = GetModuleFileNameW(nullptr, p, MAX_PATH * 4); std::wstring s(p, n); return s.substr(0, s.find_last_of(L'\\') + 1); }
  int threads() { // real cores: the doubled ones only get in each other's way
    DWORD n = 0; GetLogicalProcessorInformationEx(RelationProcessorCore, nullptr, &n); std::vector<char> b(n); int cores = 0;
    if (n && GetLogicalProcessorInformationEx(RelationProcessorCore, (PSYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX)b.data(), &n)) for (DWORD at = 0; at < n; cores++) at += ((PSYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX)(b.data() + at))->Size;
    if (!cores) cores = (int)std::thread::hardware_concurrency() / 2; return std::max(2, std::min(8, cores));
  }
}
bool Speech::library() {
  if (w.ready) return true;
  std::wstring dir = folder(); HMODULE g = LoadLibraryExW((dir + L"ggml.dll").c_str(), nullptr, LOAD_WITH_ALTERED_SEARCH_PATH), m = LoadLibraryExW((dir + L"whisper.dll").c_str(), nullptr, LOAD_WITH_ALTERED_SEARCH_PATH);
  if (!g || !m) return false;
  void (*all)(const char*) = nullptr; if (find(g, "ggml_backend_load_all_from_path", all)) all(narrow(dir).c_str());
#define GET(name) find(m, #name, w.name)
  w.ready = GET(whisper_log_set) && GET(whisper_free) && GET(whisper_context_default_params) && GET(whisper_init_from_file_with_params) && GET(whisper_full_default_params) && GET(whisper_full) && GET(whisper_full_n_segments) && GET(whisper_full_get_segment_text) && GET(whisper_full_get_segment_no_speech_prob) && GET(whisper_full_n_tokens) && GET(whisper_full_get_token_p) && GET(whisper_print_system_info);
  if (w.ready) w.whisper_log_set([](enum ggml_log_level, const char*, void*) {}, nullptr);
  return w.ready;
}
std::string Speech::about() { return w.ready ? std::string(w.whisper_print_system_info()) + " threads " + std::to_string(threads()) : "no library"; }
void Speech::unload() { if (ctx) w.whisper_free((whisper_context*)ctx); ctx = nullptr; }
bool Speech::load(const std::string& path) {
  if (!library()) return false; unload();
  auto p = w.whisper_context_default_params(); p.use_gpu = false; p.flash_attn = true;
  ctx = w.whisper_init_from_file_with_params(path.c_str(), p); if (!ctx) return false;
  Stop s; Heard h; run(Sound(RATE, 0.f), "", s, h); return true; // reads the whole file into memory now, not during the first dictation
}
/// The loudest 30 ms, and how much of the recording stands out from its own background.
static std::pair<float, int> loudness(const Sound& s) {
  const size_t n = 480; std::vector<float> f; for (size_t i = 0; i + n <= s.size(); i += n) { float e = 0; for (size_t j = i; j < i + n; j++) e += s[j] * s[j]; f.push_back(std::sqrt(e / n)); }
  if (f.empty()) return {0.f, 0}; float peak = *std::max_element(f.begin(), f.end()); auto o = f; std::sort(o.begin(), o.end());
  float need = std::max(0.003f, std::min(o[o.size() / 10] * 1.6f, peak * 0.5f)); return {peak, (int)std::count_if(f.begin(), f.end(), [&](float x) { return x > need; }) * 30};
}
Heard Speech::transcribe(const Sound& s, const std::string& prompt, Stop& stop) {
  Heard h; h.audioMs = int(s.size() / 16); auto t = GetTickCount64(); if (!ctx) { h.why = "no-model"; return h; }
  // Whisper invents words for silence, so sound that never rises above a faint hiss is not sent to it.
  auto loud = loudness(s); h.peak = loud.first; if (h.audioMs < 250 || loud.first < 0.004f || loud.second < 90) { h.ok = h.silent = true; return h; }
  float gain = std::min(8.f, std::max(1.f, 0.12f / loud.first)); Sound p(s.size() + std::max<size_t>(4800, s.size() < 20800 ? 20800 - s.size() : 0), 0.f); for (size_t i = 0; i < s.size(); i++) p[i] = s[i] * gain;
  if (!run(p, prompt, stop, h)) { h.why = stop.on ? "cancelled" : "failed"; return h; }
  h.ok = true; h.ms = int(GetTickCount64() - t); return h;
}
bool Speech::run(const Sound& s, const std::string& prompt, Stop& stop, Heard& h) {
  bool full = s.size() > size_t(RATE) * 28; auto c = (whisper_context*)ctx; auto p = w.whisper_full_default_params(WHISPER_SAMPLING_BEAM_SEARCH);
  p.beam_search.beam_size = full ? 2 : 3; p.n_threads = threads(); p.no_context = !full; p.no_timestamps = !full; p.single_segment = !full;
  p.print_progress = p.print_realtime = p.print_special = p.print_timestamps = false; p.suppress_blank = true; p.language = "en"; p.initial_prompt = prompt.empty() ? nullptr : prompt.c_str();
  // The model always looks at 30 seconds. Without a graphics chip, not looking at the empty rest of a short recording saves most of the wait.
  if (!full) p.audio_ctx = std::min(1500, std::max(512, int(s.size() / 320) + 128));
  p.abort_callback = [](void* u) { return ((Stop*)u)->on.load(); }; p.abort_callback_user_data = &stop;
  if (w.whisper_full(c, p, s.data(), (int)s.size()) != 0 || stop.on) return false;
  double sum = 0, n = 0; std::string text;
  for (int i = 0; i < w.whisper_full_n_segments(c); i++) { text += w.whisper_full_get_segment_text(c, i); h.noSpeech = std::max(h.noSpeech, (double)w.whisper_full_get_segment_no_speech_prob(c, i)); for (int k = 0; k < w.whisper_full_n_tokens(c, i); k++) { sum += w.whisper_full_get_token_p(c, i, k); n++; } }
  size_t a = text.find_first_not_of(" \t\r\n"), b = text.find_last_not_of(" \t\r\n"); h.text = a == std::string::npos ? "" : text.substr(a, b - a + 1); h.sure = n ? sum / n : 0; return true;
}
