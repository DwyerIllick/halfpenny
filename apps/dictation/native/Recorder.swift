import AVFoundation

/// Records the default microphone, or reads a sound file, into 16 kHz single-channel samples held only in memory.
final class Recorder {
  private var engine: AVAudioEngine?, converter: AVAudioConverter?, samples: [Float] = [], lastLevel = Date.distantPast
  private let lock = NSLock(), out = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16000, channels: 1, interleaved: false)!
  private(set) var fromFile = false
  private var watcher: NSObjectProtocol?
  static let longest = 16000 * 60 * 31

  static func status() -> String {
    switch AVCaptureDevice.authorizationStatus(for: .audio) { case .authorized: return "granted"; case .denied: return "denied"; case .restricted: return "restricted"; default: return "ask" }
  }

  /// Returns why it could not start, or nil. Never causes a permission question: the app asks for that itself.
  func start() -> String? {
    if sandbox { return "sandbox" }
    guard Recorder.status() == "granted" else { return "permission" }
    cancel(); fromFile = false
    let e = AVAudioEngine(), f = e.inputNode.outputFormat(forBus: 0)
    guard f.sampleRate > 0, f.channelCount > 0 else { return "no-microphone" }
    e.inputNode.installTap(onBus: 0, bufferSize: 1024, format: f) { [weak self] b, _ in self?.append(b) }
    e.prepare()
    do { try e.start() } catch { e.inputNode.removeTap(onBus: 0); return "microphone" }
    engine = e
    // Unplugging a headset stops the engine. Tell the app, so it can finish with what was heard.
    watcher = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: e, queue: .main) { [weak self] _ in if self?.engine?.isRunning == false { emit(["ev": "interrupted"]) } }
    return nil
  }
  func start(file: String) -> String? {
    cancel(); fromFile = true
    do {
      let f = try AVAudioFile(forReading: URL(fileURLWithPath: file))
      while f.framePosition < f.length {
        guard let b = AVAudioPCMBuffer(pcmFormat: f.processingFormat, frameCapacity: 4096) else { break }
        try f.read(into: b, frameCount: 4096); if b.frameLength == 0 { break }
        append(b)
      }
      return nil
    } catch { return "file" }
  }
  private func append(_ b: AVAudioPCMBuffer) {
    if converter?.inputFormat != b.format { converter = AVAudioConverter(from: b.format, to: out); converter?.downmix = b.format.channelCount > 1 }
    guard let c = converter, let o = AVAudioPCMBuffer(pcmFormat: out, frameCapacity: AVAudioFrameCount(Double(b.frameLength) * 16000 / b.format.sampleRate) + 64) else { return }
    var given = false
    c.convert(to: o, error: nil) { _, s in if given { s.pointee = .noDataNow; return nil }; given = true; s.pointee = .haveData; return b }
    take(o)
  }
  private func take(_ o: AVAudioPCMBuffer) {
    guard o.frameLength > 0, let p = o.floatChannelData?[0] else { return }
    let s = UnsafeBufferPointer(start: p, count: Int(o.frameLength))
    lock.lock(); if samples.count < Recorder.longest { samples.append(contentsOf: s) }; lock.unlock()
    if !fromFile, Date().timeIntervalSince(lastLevel) > 0.07 { lastLevel = Date(); emit(["ev": "level", "v": Double((s.reduce(0) { $0 + $1 * $1 } / Float(s.count)).squareRoot())]) }
  }
  private func close() {
    if let w = watcher { NotificationCenter.default.removeObserver(w) }; watcher = nil
    if let e = engine { e.inputNode.removeTap(onBus: 0); e.stop() }; engine = nil
  }
  func stop() -> [Float] {
    close()
    if let c = converter, let o = AVAudioPCMBuffer(pcmFormat: out, frameCapacity: 4096) { c.convert(to: o, error: nil) { _, s in s.pointee = .endOfStream; return nil }; take(o) }
    converter = nil; lock.lock(); defer { samples = []; lock.unlock() }; return samples
  }
  func cancel() { close(); converter = nil; lock.lock(); samples = []; lock.unlock() }

  static func write(_ s: [Float], to path: String) throws {
    let f = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16000, channels: 1, interleaved: false)!
    let file = try AVAudioFile(forWriting: URL(fileURLWithPath: path), settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 16000, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 32000])
    guard !s.isEmpty, let b = AVAudioPCMBuffer(pcmFormat: f, frameCapacity: AVAudioFrameCount(s.count)) else { return }
    b.frameLength = AVAudioFrameCount(s.count); s.withUnsafeBufferPointer { b.floatChannelData![0].update(from: $0.baseAddress!, count: s.count) }
    try file.write(from: b)
  }
}
