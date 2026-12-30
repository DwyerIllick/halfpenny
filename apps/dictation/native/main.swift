// The helper beside the app. It holds the speech model, records, watches the two hold keys and inserts text.
// It speaks one JSON object per line: commands on stdin, events on stdout. It stops when stdin closes, so it never outlives the app.
// With --sandbox it never touches the keyboard, the microphone, the clipboard or another app. Tests always use that.
import AppKit
import Foundation

let sandbox = CommandLine.arguments.contains("--sandbox")
let outLock = NSLock()
func emit(_ x: [String: Any]) {
  guard let d = try? JSONSerialization.data(withJSONObject: x) else { return }
  outLock.lock(); FileHandle.standardOutput.write(d + Data([10])); outLock.unlock()
}
func reply(_ id: Any?, _ x: [String: Any]) { var y = x; y["ev"] = "reply"; y["id"] = id ?? 0; emit(y) }

let speech = Speech(), recorder = Recorder(), keys = Keys(), typist = Typist()
let speechQueue = DispatchQueue(label: "speech", qos: .userInteractive), typeQueue = DispatchQueue(label: "type", qos: .userInteractive), fileQueue = DispatchQueue(label: "file", qos: .userInitiated)
/// What the key started, the file being written down, and the part of it the model is working on.
var spoken: Stop?, file: Stop?, part: Stop?

func handle(_ c: [String: Any]) {
  let id = c["id"]
  switch c["cmd"] as? String {
  case "load":
    let path = c["path"] as? String ?? ""
    speechQueue.async { let t = Date(); let ok = speech.load(path); reply(id, ["ok": ok, "ms": Int(Date().timeIntervalSince(t) * 1000)]) }
  case "unload": speechQueue.async { speech.unload(); reply(id, ["ok": true]) }
  case "permissions": reply(id, permissions())
  case "keys":
    keys.dictate = c["dictate"] as? String ?? "rightOption"; keys.command = c["command"] as? String ?? ""
    keys.enabled = c["on"] as? Bool ?? true; keys.refresh(); reply(id, ["ok": true, "watching": keys.watching])
  case "active": keys.active = c["on"] as? Bool ?? false
  case "start":
    if let e = recorder.start() { reply(id, ["ok": false, "why": e]) } else { reply(id, ["ok": true]) }
  case "cancel": recorder.cancel(); spoken?.on = true; reply(id, ["ok": true])
  case "stop":
    // The last syllable is still on its way from the microphone when the key comes up.
    DispatchQueue.main.asyncAfter(deadline: .now() + (recorder.fromFile ? 0 : 0.15)) { finish(recorder.stop(), c) }
  case "file":
    // A recording goes through the same conversion, level check and model as the microphone.
    if let e = recorder.start(file: c["path"] as? String ?? "") { reply(id, ["ok": false, "why": e]) } else { finish(recorder.stop(), c) }
  case "listen": let s = Stop(); file = s; fileQueue.async { reply(id, listen(c, s)) }
  case "stop-listen": file?.on = true; part?.on = true
  case "onscreen":
    // Whether macOS really draws a window of ours. The app itself can believe it is visible when it isn't.
    let w = (CGWindowListCopyWindowInfo(.optionIncludingWindow, CGWindowID(c["window"] as? Int ?? 0)) as? [[String: Any]])?.first
    reply(id, ["ok": true, "on": w?[kCGWindowIsOnscreen as String] as? Bool ?? false])
  case "front": reply(id, typist.front())
  case "selection": typeQueue.async { reply(id, typist.selection()) }
  case "insert": typeQueue.async { typist.insert(c["text"] as? String ?? "", pid: c["pid"] as? Int ?? 0) { reply(id, $0) } }
  case "return": DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { reply(id, ["ok": typist.enter(pid: c["pid"] as? Int ?? 0)]) }
  case "copy": reply(id, ["ok": typist.copy(c["text"] as? String ?? "")])
  case "selftest": reply(id, ["failures": Typist.selfTest() + Keys.selfTest() + SoundFile.selfTest()])
  default: reply(id, ["ok": false, "why": "unknown"])
  }
}
func finish(_ samples: [Float], _ c: [String: Any]) {
  let prompt = c["prompt"] as? String ?? "", save = c["save"] as? String
  let stop = Stop(); spoken = stop
  speechQueue.async {
    if let save { try? Recorder.write(samples, to: save) }
    reply(c["id"], speech.transcribe(samples, prompt: prompt, stop: stop))
  }
  // Someone is waiting for this one, so a file that is being written down lets it go first and then does its part again.
  part?.on = true
}
/// Writes down a whole file, a minute or so at a time. It never touches the microphone, so the key works as usual meanwhile.
func listen(_ c: [String: Any], _ stop: Stop) -> [String: Any] {
  let t = Date(), prompt = c["prompt"] as? String ?? ""; var parts: [[String: Any]] = []
  guard let f = SoundFile(c["path"] as? String ?? "") else { return ["ok": false, "why": "format"] }
  while !stop.on, let s = f.next() {
    var r: [String: Any] = [:]
    repeat {
      let now = Stop(); DispatchQueue.main.sync { part = now }
      if stop.on { break }
      speechQueue.sync { r = now.on ? ["why": "cancelled"] : speech.transcribe(s, prompt: prompt, stop: now) }
    } while !stop.on && r["why"] as? String == "cancelled"
    if stop.on { break }
    guard r["ok"] as? Bool == true else { return r }
    parts.append(["text": r["text"] ?? "", "noSpeech": r["noSpeech"] ?? 0])
    let heard = Double(f.read) / Double(SoundFile.rate); emit(["ev": "listened", "part": f.seconds > 0 ? min(1, heard / f.seconds) : 0])
  }
  DispatchQueue.main.sync { part = nil }
  if stop.on { return ["ok": false, "why": "cancelled"] }
  if f.read == 0 { return ["ok": false, "why": "format"] }
  return ["ok": true, "parts": parts, "damaged": f.damaged, "audioMs": f.read / 16, "ms": Int(Date().timeIntervalSince(t) * 1000)]
}
func permissions() -> [String: Any] { ["mic": sandbox ? "test" : Recorder.status(), "keys": sandbox ? false : AXIsProcessTrusted(), "watching": keys.watching] }

Thread.detachNewThread {
  while let line = readLine(strippingNewline: true) {
    guard let c = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any] else { continue }
    DispatchQueue.main.async { handle(c) }
  }
  _exit(0) // plain exit() makes the graphics library complain about the model it still holds
}
var last = ""
let timer = Timer(timeInterval: 1.5, repeats: true) { _ in
  keys.refresh()
  let p = permissions(), now = "\(p["mic"] ?? "")\(p["keys"] ?? "")\(p["watching"] ?? "")"
  if now != last { last = now; var e = p; e["ev"] = "permissions"; emit(e) }
}
RunLoop.main.add(timer, forMode: .common)
emit(["ev": "ready", "sandbox": sandbox])
RunLoop.main.run()
