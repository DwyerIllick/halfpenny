import Foundation
import whisper

/// Lets one piece of work be stopped without touching any other.
final class Stop { var on = false }

/// Keeps one speech model in memory and turns 16 kHz sound into text.
final class Speech {
  private var ctx: OpaquePointer?
  init() { whisper_log_set({ _, _, _ in }, nil); ggml_log_set({ _, _, _ in }, nil) }

  func unload() { if let c = ctx { whisper_free(c) }; ctx = nil }
  func load(_ path: String) -> Bool {
    unload()
    var p = whisper_context_default_params(); p.use_gpu = true; p.flash_attn = true
    ctx = whisper_init_from_file_with_params(path, p)
    if ctx != nil { _ = run([Float](repeating: 0, count: 16000), prompt: "", Stop()) } // the first run compiles the graphics code, so do it now
    return ctx != nil
  }

  func transcribe(_ s: [Float], prompt: String, stop: Stop) -> [String: Any] {
    let ms = s.count / 16, t = Date()
    guard ctx != nil else { return ["ok": false, "why": "no-model"] }
    // Whisper invents words for silence, so sound that never rises above a faint hiss is not sent to it.
    let loud = Speech.loudness(s)
    if ms < 250 || loud.peak < 0.004 || loud.speechMs < 90 { return ["ok": true, "text": "", "silent": true, "audioMs": ms, "ms": 0, "peak": loud.peak] }
    let gain = min(8, max(1, 0.12 / loud.peak)), padded = s.map { $0 * gain } + [Float](repeating: 0, count: max(4800, 20800 - s.count))
    guard let r = run(padded, prompt: prompt, stop) else { return ["ok": false, "why": stop.on ? "cancelled" : "failed"] }
    return ["ok": true, "text": r.text, "sure": r.sure, "noSpeech": r.noSpeech, "audioMs": ms, "ms": Int(Date().timeIntervalSince(t) * 1000), "peak": loud.peak]
  }

  /// The loudest 30 ms, and how much of the recording stands out from its own background.
  static func loudness(_ s: [Float]) -> (peak: Float, speechMs: Int) {
    let n = 480; var f: [Float] = []
    for i in stride(from: 0, to: s.count - n + 1, by: n) { var e: Float = 0; for j in i..<(i + n) { e += s[j] * s[j] }; f.append((e / Float(n)).squareRoot()) }
    guard let peak = f.max() else { return (0, 0) }
    let floor = f.sorted()[f.count / 10], need = max(0.003, min(floor * 1.6, peak * 0.5))
    return (peak, f.filter { $0 > need }.count * 30)
  }

  private func run(_ s: [Float], prompt: String, _ stop: Stop) -> (text: String, sure: Double, noSpeech: Double)? {
    guard let ctx else { return nil }
    var p = whisper_full_default_params(WHISPER_SAMPLING_BEAM_SEARCH)
    let long = s.count > 16000 * 28
    p.beam_search.beam_size = long ? 2 : 5
    p.n_threads = 4; p.no_context = !long; p.no_timestamps = !long; p.single_segment = !long
    p.print_progress = false; p.print_realtime = false; p.print_special = false; p.print_timestamps = false
    p.suppress_blank = true
    p.abort_callback = { u in Unmanaged<Stop>.fromOpaque(u!).takeUnretainedValue().on }
    p.abort_callback_user_data = Unmanaged.passUnretained(stop).toOpaque()
    let code = withExtendedLifetime(stop) { "en".withCString { l in prompt.withCString { q in p.language = l; p.initial_prompt = prompt.isEmpty ? nil : q; return s.withUnsafeBufferPointer { whisper_full(ctx, p, $0.baseAddress, Int32($0.count)) } } } }
    guard code == 0, !stop.on else { return nil }
    var text = "", sum = 0.0, n = 0.0, quiet = 0.0
    let segs = whisper_full_n_segments(ctx)
    for i in 0..<segs {
      text += String(cString: whisper_full_get_segment_text(ctx, i)); quiet = max(quiet, Double(whisper_full_get_segment_no_speech_prob(ctx, i)))
      for k in 0..<whisper_full_n_tokens(ctx, i) { sum += Double(whisper_full_get_token_p(ctx, i, k)); n += 1 }
    }
    return (text.trimmingCharacters(in: .whitespacesAndNewlines), n > 0 ? sum / n : 0, quiet)
  }
}
