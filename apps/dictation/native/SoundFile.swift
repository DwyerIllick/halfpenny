import AVFoundation

/// Reads the sound in an audio or video file a little at a time, as 16 kHz single-channel samples, so a file of many hours needs no more memory than a short one.
final class SoundFile {
  static let rate = 16000, most = rate * 75, least = rate * 40
  /// How long the file says it is.
  private(set) var seconds = 0.0
  /// The file stopped making sense well before its end.
  var damaged: Bool { failed && Double(read) / Double(SoundFile.rate) < seconds * 0.97 - 1 }
  private var failed = false
  private(set) var read = 0
  private var more: () -> [Float]? = { nil }
  private var held: [Float] = [], ended = false

  /// Nil when macOS can't read this kind of file.
  init?(_ path: String) {
    let url = URL(fileURLWithPath: path), asset = AVURLAsset(url: url), tracks = asset.tracks(withMediaType: .audio)
    // A screen recording can keep the microphone and the computer's own sound apart. Those are mixed.
    if tracks.count > 1, mix(asset, tracks) { return }
    if open(url) { return }
    if !tracks.isEmpty, mix(asset, tracks) || mix(asset, [tracks[0]]) { return }
    return nil
  }

  private func open(_ url: URL) -> Bool {
    guard let f = try? AVAudioFile(forReading: url) else { return false }
    let from = f.processingFormat, channels = Int(from.channelCount), n: AVAudioFrameCount = 16384
    guard from.commonFormat == .pcmFormatFloat32, !from.isInterleaved, channels > 0, from.sampleRate > 0, f.length > 0,
      let one = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: from.sampleRate, channels: 1, interleaved: false),
      let out = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(SoundFile.rate), channels: 1, interleaved: false),
      let converter = AVAudioConverter(from: one, to: out), let b = AVAudioPCMBuffer(pcmFormat: from, frameCapacity: n), let mono = AVAudioPCMBuffer(pcmFormat: one, frameCapacity: n) else { return false }
    seconds = Double(f.length) / from.sampleRate; var over = false
    more = { [weak self] in
      if over { return nil }
      guard let o = AVAudioPCMBuffer(pcmFormat: out, frameCapacity: AVAudioFrameCount(Double(n) * Double(SoundFile.rate) / from.sampleRate) + 4096) else { return nil }
      if f.framePosition < f.length { do { try f.read(into: b, frameCount: n) } catch { b.frameLength = 0; self?.failed = true } } else { b.frameLength = 0 }
      over = b.frameLength == 0
      if !over, let d = b.floatChannelData, let m = mono.floatChannelData?[0] {
        // Every channel counts, so an interview with one person on each side keeps both.
        let count = Int(b.frameLength); mono.frameLength = b.frameLength
        for i in 0..<count { var sum: Float = 0; for c in 0..<channels { sum += d[c][i] }; m[i] = sum / Float(channels) }
      }
      var given = false
      converter.convert(to: o, error: nil) { _, s in
        if over { s.pointee = .endOfStream; return nil }
        if given { s.pointee = .noDataNow; return nil }
        given = true; s.pointee = .haveData; return mono
      }
      return o.floatChannelData.map { Array(UnsafeBufferPointer(start: $0[0], count: Int(o.frameLength))) } ?? []
    }
    return true
  }
  private func mix(_ asset: AVURLAsset, _ tracks: [AVAssetTrack]) -> Bool {
    guard let r = try? AVAssetReader(asset: asset) else { return false }
    let o = AVAssetReaderAudioMixOutput(audioTracks: tracks, audioSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: SoundFile.rate, AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false])
    guard r.canAdd(o) else { return false }
    r.add(o); guard r.startReading() else { return false }
    seconds = asset.duration.seconds.isFinite ? asset.duration.seconds : 0
    more = { [weak self] in
      guard let s = o.copyNextSampleBuffer() else { if r.status == .failed { self?.failed = true }; return nil }
      guard let d = CMSampleBufferGetDataBuffer(s) else { return [] }
      let bytes = CMBlockBufferGetDataLength(d); var x = [Float](repeating: 0, count: bytes / 4)
      x.withUnsafeMutableBytes { _ = CMBlockBufferCopyDataBytes(d, atOffset: 0, dataLength: $0.count, destination: $0.baseAddress!) }
      return x
    }
    return true
  }

  /// The next minute or so, ending in a pause, or nil at the end.
  func next() -> [Float]? {
    while !ended, held.count < SoundFile.most { if let x = autoreleasepool(invoking: more) { held += x } else { ended = true } }
    if held.isEmpty { return nil }
    let cut = held.count < SoundFile.most ? held.count : SoundFile.pause(held), part = Array(held[..<cut])
    held.removeFirst(cut); read += cut; return part
  }

  /// The middle of the longest pause in the later part, because the longest pauses are usually between sentences.
  static func pause(_ s: [Float]) -> Int {
    let n = 480, first = (least + n - 1) / n; var level: [Float] = []
    for i in stride(from: 0, to: s.count - n + 1, by: n) { var e: Float = 0; for j in i..<(i + n) { e += s[j] * s[j] }; level.append((e / Float(n)).squareRoot()) }
    let late = level[first...], order = late.sorted(), quiet = max(0.002, min(order[order.count / 10] * 1.6, order[order.count * 9 / 10] * 0.5)); var best = (length: 0, at: 0), start = -1
    for i in first...level.count {
      if i < level.count, level[i] <= quiet { if start < 0 { start = i } } else if start >= 0 { if i - start > best.length { best = (i - start, (i + start) / 2) }; start = -1 }
    }
    return (best.length > 0 ? best.at : late.indices.min { late[$0] < late[$1] }!) * n
  }

  static func selfTest() -> [String] {
    var s = [Float](repeating: 0.1, count: most); for i in (rate * 50)..<(rate * 51) { s[i] = 0 }; for i in (rate * 60)..<(rate * 60 + 4000) { s[i] = 0 }
    let at = Double(pause(s)) / Double(rate), loud = pause([Float](repeating: 0.1, count: most))
    return (abs(at - 50.5) < 0.1 ? [] : ["cut at \(at) seconds instead of in the longest pause"]) + (loud >= least && loud <= most ? [] : ["no cut in steady sound"])
  }
}
