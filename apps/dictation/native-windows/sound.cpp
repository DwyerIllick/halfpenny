#include "common.h"
#include <algorithm>
#include <audioclient.h>
#include <cmath>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <mmdeviceapi.h>
#include <propvarutil.h>
#include <thread>
#include <wrl/client.h>
using Microsoft::WRL::ComPtr;

// ---------- the microphone ----------
namespace {
  std::thread worker; std::atomic<bool> going{false}; std::mutex lock; Sound samples; constexpr size_t LONGEST = size_t(RATE) * 60 * 31;
  std::string allowed(const wchar_t* key) { wchar_t v[32]; DWORD n = sizeof v; return RegGetValueW(HKEY_CURRENT_USER, key, L"Value", RRF_RT_REG_SZ, nullptr, v, &n) == ERROR_SUCCESS ? narrow(v) : ""; }
  ComPtr<IMMDevice> microphone() {
    ComPtr<IMMDeviceEnumerator> e; ComPtr<IMMDevice> d; if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(&e)))) return nullptr;
    // A headset marked for calls comes first, then the ordinary default.
    if (FAILED(e->GetDefaultAudioEndpoint(eCapture, eConsole, &d)) && FAILED(e->GetDefaultAudioEndpoint(eCapture, eCommunications, &d))) return nullptr; return d;
  }
  struct Com { bool on = SUCCEEDED(CoInitializeEx(nullptr, COINIT_MULTITHREADED)); ~Com() { if (on) CoUninitialize(); } };
  void record(HANDLE begun, std::string* why) {
    Com com; ComPtr<IAudioClient> a; ComPtr<IAudioCaptureClient> c; auto d = microphone();
    auto fail = [&](const char* w) { *why = w; SetEvent(begun); }; if (!d) return fail("no-microphone");
    WAVEFORMATEX f{}; f.wFormatTag = WAVE_FORMAT_IEEE_FLOAT; f.nChannels = 1; f.nSamplesPerSec = RATE; f.wBitsPerSample = 32; f.nBlockAlign = 4; f.nAvgBytesPerSec = RATE * 4;
    HRESULT r = d->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, &a);
    if (SUCCEEDED(r)) r = a->Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, 5000000, 0, &f, nullptr);
    if (SUCCEEDED(r)) r = a->GetService(IID_PPV_ARGS(&c)); if (SUCCEEDED(r)) r = a->Start();
    if (FAILED(r)) return fail(r == E_ACCESSDENIED ? "permission" : "microphone");
    SetEvent(begun); ULONGLONG said = 0; float energy = 0; int counted = 0;
    auto drain = [&]() -> bool {
      UINT32 n = 0; HRESULT q; while (SUCCEEDED(q = c->GetNextPacketSize(&n)) && n) {
        BYTE* p; DWORD flags; if (FAILED(q = c->GetBuffer(&p, &n, &flags, nullptr, nullptr))) break; if (q == AUDCLNT_S_BUFFER_EMPTY) break;
        { std::lock_guard<std::mutex> l(lock); if (samples.size() < LONGEST) { if (flags & AUDCLNT_BUFFERFLAGS_SILENT) samples.insert(samples.end(), n, 0.f); else samples.insert(samples.end(), (float*)p, (float*)p + n); } }
        if (!(flags & AUDCLNT_BUFFERFLAGS_SILENT)) for (UINT32 i = 0; i < n; i++) energy += ((float*)p)[i] * ((float*)p)[i]; counted += (int)n; c->ReleaseBuffer(n);
      }
      return SUCCEEDED(q);
    };
    while (going) {
      Sleep(12); if (!drain()) { emit(Out().s("ev", "interrupted")); break; } // unplugged: the app finishes with what was heard
      if (counted && GetTickCount64() - said > 70) { said = GetTickCount64(); emit(Out().s("ev", "level").n("v", std::sqrt(energy / counted))); energy = 0; counted = 0; }
    }
    drain(); a->Stop();
  }
}
std::string Recorder::status() {
  const wchar_t* k = L"Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone";
  if (allowed(k) == "Deny" || allowed((std::wstring(k) + L"\\NonPackaged").c_str()) == "Deny") return "denied";
  Com com; return microphone() ? "granted" : "none";
}
std::string Recorder::start() {
  if (sandbox) return "sandbox"; if (status() == "denied") return "permission"; cancel(); going = true; std::string why; HANDLE begun = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  worker = std::thread(record, begun, &why); WaitForSingleObject(begun, INFINITE); CloseHandle(begun); if (!why.empty()) { going = false; worker.join(); } return why;
}
Sound Recorder::stop() { going = false; if (worker.joinable()) worker.join(); std::lock_guard<std::mutex> l(lock); Sound s; s.swap(samples); return s; }
void Recorder::cancel() { stop(); }
bool Recorder::write(const Sound& s, const std::string& path) {
  FILE* f = _wfopen(wide(path).c_str(), L"wb"); if (!f) return false; DWORD bytes = DWORD(s.size() * 2), all = bytes + 36, rate = RATE, per = RATE * 2, sixteen = 16; WORD one = 1, two = 2, bits = 16;
  fwrite("RIFF", 1, 4, f); fwrite(&all, 4, 1, f); fwrite("WAVEfmt ", 1, 8, f); fwrite(&sixteen, 4, 1, f); fwrite(&one, 2, 1, f); fwrite(&one, 2, 1, f); fwrite(&rate, 4, 1, f); fwrite(&per, 4, 1, f); fwrite(&two, 2, 1, f); fwrite(&bits, 2, 1, f); fwrite("data", 1, 4, f); fwrite(&bytes, 4, 1, f);
  std::vector<short> x(s.size()); for (size_t i = 0; i < s.size(); i++) x[i] = short(std::max(-1.f, std::min(1.f, s[i])) * 32767); fwrite(x.data(), 2, x.size(), f); return fclose(f) == 0;
}

// ---------- files ----------
namespace {
  constexpr size_t MOST = size_t(RATE) * 75, LEAST = size_t(RATE) * 40; constexpr double PI = 3.14159265358979323846;
  /// Changes the rate of a sound that arrives in pieces, leaving out what the new rate can't hold.
  class Resampler {
    double step, cut, at; int half; Sound in; double begun; // `at` and `begun` count samples of the source
  public:
    explicit Resampler(double from) : step(from / RATE), cut(std::min(1.0, RATE / from) * 0.94), at(0), half((int)std::ceil(16 / std::min(1.0, RATE / from))), begun(0) { in.assign(half, 0.f); begun = -half; }
    void add(const float* p, size_t n, Sound& out) {
      in.insert(in.end(), p, p + n); double end = begun + double(in.size());
      for (; at + half < end; at += step) { long long mid = (long long)std::floor(at); double sum = 0, all = 0; for (long long k = mid - half + 1; k <= mid + half; k++) { long long i = k - (long long)begun; if (i < 0 || i >= (long long)in.size()) continue; double x = at - double(k), u = x / half, win = std::abs(u) < 1 ? 0.42 + 0.5 * std::cos(PI * u) + 0.08 * std::cos(2 * PI * u) : 0, y = x == 0 ? cut : std::sin(PI * x * cut) / (PI * x); sum += in[(size_t)i] * y * win; all += y * win; } out.push_back(float(all != 0 ? sum / all : 0)); }
      double keep = std::floor(at) - half - 1; if (keep > begun) { size_t gone = std::min(in.size(), size_t(keep - begun)); in.erase(in.begin(), in.begin() + gone); begun += double(gone); }
    }
    void finish(Sound& out) { std::vector<float> z(half + 1, 0.f); add(z.data(), z.size(), out); }
  };
}
struct SoundFile::Track { ComPtr<IMFSourceReader> r; DWORD stream = 0; UINT32 channels = 1, rate = RATE; std::unique_ptr<Resampler> to; Sound got; bool over = false, bad = false;
  bool format() { ComPtr<IMFMediaType> t; if (FAILED(r->GetCurrentMediaType(stream, &t))) return false; UINT32 c = 0, h = 0; t->GetUINT32(MF_MT_AUDIO_NUM_CHANNELS, &c); t->GetUINT32(MF_MT_AUDIO_SAMPLES_PER_SECOND, &h); if (!c || !h) return false; channels = c; if (!to || h != rate) { rate = h; to = std::make_unique<Resampler>(h); } return true; }
  void pull() {
    ComPtr<IMFSample> s; DWORD flags = 0; HRESULT q = r->ReadSample(stream, 0, nullptr, &flags, nullptr, &s);
    if (FAILED(q) || (flags & MF_SOURCE_READERF_ERROR)) { bad = over = true; to->finish(got); return; } if (flags & MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED) format();
    if (s) { ComPtr<IMFMediaBuffer> b; BYTE* p; DWORD n; if (SUCCEEDED(s->ConvertToContiguousBuffer(&b)) && SUCCEEDED(b->Lock(&p, nullptr, &n))) { size_t frames = n / 4 / channels; Sound m(frames); auto f = (const float*)p; for (size_t i = 0; i < frames; i++) { float x = 0; for (UINT32 c = 0; c < channels; c++) x += f[i * channels + c]; m[i] = x / channels; } b->Unlock(); to->add(m.data(), m.size(), got); } }
    if (flags & MF_SOURCE_READERF_ENDOFSTREAM) { over = true; to->finish(got); }
  } };
SoundFile::SoundFile(const std::string& path) {
  static bool begun = SUCCEEDED(MFStartup(MF_VERSION, MFSTARTUP_LITE)); if (!begun) return;
  // A screen recording can keep the microphone and the computer's own sound apart. Those are mixed, each with a reader of its own.
  for (DWORD i = 0; i < 16; i++) {
    ComPtr<IMFSourceReader> r; if (FAILED(MFCreateSourceReaderFromURL(wide(path).c_str(), nullptr, &r))) break;
    ComPtr<IMFMediaType> t; if (FAILED(r->GetNativeMediaType(i, 0, &t))) break; GUID major{}; t->GetMajorType(&major); if (major != MFMediaType_Audio) continue;
    ComPtr<IMFMediaType> want; MFCreateMediaType(&want); want->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Audio); want->SetGUID(MF_MT_SUBTYPE, MFAudioFormat_Float);
    r->SetStreamSelection((DWORD)MF_SOURCE_READER_ALL_STREAMS, FALSE); r->SetStreamSelection(i, TRUE); if (FAILED(r->SetCurrentMediaType(i, nullptr, want.Get()))) continue;
    auto k = std::make_unique<Track>(); k->r = r; k->stream = i; if (!k->format()) continue; tracks.push_back(std::move(k));
    PROPVARIANT v; PropVariantInit(&v); if (SUCCEEDED(r->GetPresentationAttribute((DWORD)MF_SOURCE_READER_MEDIASOURCE, MF_PD_DURATION, &v))) { LONGLONG d = 0; PropVariantToInt64(v, &d); seconds = std::max(seconds, d / 1e7); PropVariantClear(&v); }
  }
  good = !tracks.empty();
}
SoundFile::~SoundFile() = default;
bool SoundFile::more() {
  for (auto& t : tracks) while (!t->over && t->got.size() < 4096) t->pull();
  size_t n = 0, live = SIZE_MAX; for (auto& t : tracks) { n = std::max(n, t->got.size()); if (!t->over) live = std::min(live, t->got.size()); failed = failed || t->bad; }
  n = std::min(n, live); if (!n) return false; size_t at = held.size(); held.resize(at + n, 0.f);
  for (auto& t : tracks) { size_t k = std::min(n, t->got.size()); for (size_t i = 0; i < k; i++) held[at + i] += t->got[i]; t->got.erase(t->got.begin(), t->got.begin() + k); } return true;
}
/// The next minute or so, ending in a pause, or false at the end.
bool SoundFile::next(Sound& o) { while (!ended && held.size() < MOST) if (!more()) ended = true; if (held.empty()) return false; size_t cut = held.size() < MOST ? held.size() : pause(held); o.assign(held.begin(), held.begin() + cut); held.erase(held.begin(), held.begin() + cut); read += (long long)cut; return true; }
/// The middle of the longest pause in the later part, because the longest pauses are usually between sentences.
size_t SoundFile::pause(const Sound& s) {
  const size_t n = 480, first = (LEAST + n - 1) / n; std::vector<float> level; for (size_t i = 0; i + n <= s.size(); i += n) { float e = 0; for (size_t j = i; j < i + n; j++) e += s[j] * s[j]; level.push_back(std::sqrt(e / n)); }
  std::vector<float> o(level.begin() + first, level.end()); std::sort(o.begin(), o.end()); float quiet = std::max(0.002f, std::min(o[o.size() / 10] * 1.6f, o[o.size() * 9 / 10] * 0.5f)); size_t best = 0, at = 0; long long start = -1;
  for (size_t i = first; i <= level.size(); i++) { if (i < level.size() && level[i] <= quiet) { if (start < 0) start = (long long)i; } else if (start >= 0) { size_t len = i - (size_t)start; if (len > best) { best = len; at = (i + (size_t)start) / 2; } start = -1; } }
  return (best ? at : size_t(std::min_element(level.begin() + first, level.end()) - level.begin())) * n;
}
std::vector<std::string> selfTestSound() {
  std::vector<std::string> bad; Sound s(MOST, 0.1f); std::fill(s.begin() + RATE * 50, s.begin() + RATE * 51, 0.f); std::fill(s.begin() + RATE * 60, s.begin() + RATE * 60 + 4000, 0.f);
  double at = double(SoundFile::pause(s)) / RATE; if (std::abs(at - 50.5) > 0.1) bad.push_back("cut at " + std::to_string(at)); size_t loud = SoundFile::pause(Sound(MOST, 0.1f)); if (loud < LEAST || loud > MOST) bad.push_back("no cut in steady sound");
  for (double from : {8000., 22050., 44100., 48000., 96000.}) for (double hz : {440., 3000., 11000.}) {
    if (hz > from / 2) continue; Resampler r(from); Sound in(size_t(from * 2)), out; for (size_t i = 0; i < in.size(); i++) in[i] = float(std::sin(2 * PI * hz * i / from)); for (size_t i = 0; i < in.size(); i += 777) r.add(in.data() + i, std::min<size_t>(777, in.size() - i), out); r.finish(out);
    double e = 0, worst = 0; for (size_t i = 4000; i < 28000 && i < out.size(); i++) { double want = hz < 8000 ? std::sin(2 * PI * hz * i / RATE) : 0; e += out[i] * out[i]; worst = std::max(worst, std::abs(out[i] - want)); }
    if (std::abs((long long)out.size() - 32000) > 60 || worst > 0.02) bad.push_back("changing " + std::to_string((int)from) + " with a tone of " + std::to_string((int)hz) + ": length " + std::to_string(out.size()) + ", off by " + std::to_string(worst));
  }
  return bad;
}
