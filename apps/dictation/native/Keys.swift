import AppKit
import Carbon.HIToolbox

/// Watches for the two hold keys anywhere on the Mac. It reports only "held", "released" and "some other key", never which key,
/// and nothing about typing leaves this file.
final class Keys {
  struct Hold { let code: Int64; let bit: UInt64 }
  static let all: [String: Hold] = [
    "rightOption": Hold(code: 61, bit: 0x40), "rightCommand": Hold(code: 54, bit: 0x10), "rightControl": Hold(code: 62, bit: 0x2000),
    "rightShift": Hold(code: 60, bit: 0x4), "leftControl": Hold(code: 59, bit: 0x1), "fn": Hold(code: 63, bit: 0x800000),
  ]
  var dictate = "rightOption", command = "rightCommand", enabled = false
  /// While a dictation is under way, Escape belongs to it and is kept from the app in front.
  var active = false { didSet { if active != oldValue { typed = false } } }
  /// Something else was typed since our key was last pressed, so Return belongs to that and not to the dictation.
  private var typed = false
  private var held: String?, eatUp: Int64 = -1
  private var tap: CFMachPort?, loop: CFRunLoop?
  var watching: Bool { tap != nil }

  /// Starts or stops watching to match the permission. A tap left in place after the permission is taken away can block typing.
  func refresh() {
    let want = enabled && !sandbox && AXIsProcessTrusted()
    if want, tap == nil { open() }
    if !want, tap != nil { close() }
  }
  private func close() {
    if let t = tap { CGEvent.tapEnable(tap: t, enable: false); CFMachPortInvalidate(t) }
    if let l = loop { CFRunLoopStop(l) }; tap = nil; loop = nil; held = nil
  }
  private func open() {
    let mask = (1 << CGEventType.flagsChanged.rawValue) | (1 << CGEventType.keyDown.rawValue) | (1 << CGEventType.keyUp.rawValue)
    guard let t = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: CGEventMask(mask), callback: { _, type, e, me in
      let k = Unmanaged<Keys>.fromOpaque(me!).takeUnretainedValue()
      if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput { if let t = k.tap { CGEvent.tapEnable(tap: t, enable: true) }; return Unmanaged.passUnretained(e) }
      return k.see(type, code: e.getIntegerValueField(.keyboardEventKeycode), flags: e.flags.rawValue, repeated: e.getIntegerValueField(.keyboardEventAutorepeat) != 0, at: Double(e.timestamp) / 1e6) ? nil : Unmanaged.passUnretained(e)
    }, userInfo: Unmanaged.passUnretained(self).toOpaque()) else { return }
    tap = t
    // Its own thread, so slow work elsewhere can never delay the user's typing.
    let th = Thread { [weak self] in
      self?.loop = CFRunLoopGetCurrent()
      CFRunLoopAddSource(CFRunLoopGetCurrent(), CFMachPortCreateRunLoopSource(nil, t, 0), .commonModes); CGEvent.tapEnable(tap: t, enable: true); CFRunLoopRun()
    }
    th.qualityOfService = .userInteractive; th.start()
  }

  var tell: ([String: Any]) -> Void = { emit($0) }
  /// Returns true when the event should go no further.
  func see(_ type: CGEventType, code: Int64, flags: UInt64, repeated: Bool, at: Double) -> Bool {
    if type == .flagsChanged {
      for name in [dictate, command] {
        guard let h = Keys.all[name], h.code == code else { continue }
        let down = flags & h.bit != 0, which = name == dictate ? "dictate" : "command"
        // Held together with another modifier it is an ordinary shortcut.
        let others = flags & (0x1 | 0x2 | 0x4 | 0x8 | 0x10 | 0x20 | 0x40 | 0x2000) & ~h.bit
        if down, held == nil, others == 0 { held = name; typed = false; tell(["ev": "key", "key": which, "down": true, "t": at]) }
        else if down, held != nil, held != name { tell(["ev": "key", "key": "other", "t": at]) }
        else if !down, held == name { held = nil; tell(["ev": "key", "key": which, "down": false, "t": at]) }
        return false
      }
      if held != nil { tell(["ev": "key", "key": "other", "t": at]) }
      return false
    }
    if type == .keyUp { if code == eatUp { eatUp = -1; return true }; return false }
    if code == Int64(kVK_Escape), active { if !repeated { eatUp = code; tell(["ev": "key", "key": "escape", "t": at]) }; return true }
    if code == Int64(kVK_Space), held == dictate, active { if !repeated { eatUp = code; tell(["ev": "key", "key": "space", "t": at]) }; return true }
    // Return ends a recording that needs no holding, and waits for the text while it is being written. With Shift and the like it is left alone.
    if code == Int64(kVK_Return) || code == Int64(kVK_ANSI_KeypadEnter), active, held == nil, !typed, flags & 0x1E0000 == 0 { if !repeated { eatUp = code; tell(["ev": "key", "key": "return", "t": at]) }; return true }
    if active { typed = true }
    if held != nil, !repeated { tell(["ev": "key", "key": "other", "t": at]) }
    return false
  }

  static func selfTest() -> [String] {
    var bad: [String] = [], got: [String] = []
    let k = Keys(); k.dictate = "rightOption"; k.command = "rightCommand"; k.tell = { got.append("\($0["key"]!)\(($0["down"] as? Bool).map { $0 ? "+" : "-" } ?? "")") }
    func check(_ name: String, _ want: [String]) { if got != want { bad.append("\(name): \(got)") }; got = [] }
    _ = k.see(.flagsChanged, code: 61, flags: 0x80040, repeated: false, at: 0); _ = k.see(.flagsChanged, code: 61, flags: 0, repeated: false, at: 1); check("hold", ["dictate+", "dictate-"])
    _ = k.see(.flagsChanged, code: 58, flags: 0x80020, repeated: false, at: 0); check("left option", [])
    _ = k.see(.flagsChanged, code: 56, flags: 0x20002, repeated: false, at: 0); _ = k.see(.flagsChanged, code: 61, flags: 0xA0042, repeated: false, at: 1); check("with shift", [])
    if k.see(.keyDown, code: 53, flags: 0, repeated: false, at: 0) { bad.append("escape taken while idle") }
    k.active = true
    if !k.see(.keyDown, code: 53, flags: 0, repeated: false, at: 0) || !k.see(.keyUp, code: 53, flags: 0, repeated: false, at: 0) || k.see(.keyUp, code: 53, flags: 0, repeated: false, at: 0) { bad.append("escape not taken once") }
    check("escape", ["escape"])
    _ = k.see(.flagsChanged, code: 61, flags: 0x80040, repeated: false, at: 0)
    if !k.see(.keyDown, code: 49, flags: 0x80040, repeated: false, at: 1) { bad.append("space not taken") }
    if k.see(.keyDown, code: 14, flags: 0x80040, repeated: false, at: 2) { bad.append("letter taken") }
    check("space, letter", ["dictate+", "space", "other"])
    if k.see(.keyDown, code: 36, flags: 0x80040, repeated: false, at: 3) { bad.append("return taken while held") }
    _ = k.see(.flagsChanged, code: 61, flags: 0, repeated: false, at: 4); got = []
    if k.see(.keyDown, code: 36, flags: 0, repeated: false, at: 5) { bad.append("return taken after typing") }
    _ = k.see(.flagsChanged, code: 61, flags: 0x80040, repeated: false, at: 6); _ = k.see(.flagsChanged, code: 61, flags: 0, repeated: false, at: 7); got = []
    if k.see(.keyDown, code: 36, flags: 0x20002, repeated: false, at: 8) { bad.append("shift return taken") }
    k.active = false; k.active = true
    if !k.see(.keyDown, code: 36, flags: 0, repeated: false, at: 9) || !k.see(.keyDown, code: 36, flags: 0, repeated: true, at: 10) || !k.see(.keyUp, code: 36, flags: 0, repeated: false, at: 11) { bad.append("return not taken") }
    k.active = false; if k.see(.keyDown, code: 36, flags: 0, repeated: false, at: 12) { bad.append("return taken while idle") }
    check("return", ["return"])
    return bad
  }
}
