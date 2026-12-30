#include "common.h"
#include <cmath>
#include <cstdio>
#include <cstdlib>

std::wstring wide(const std::string& s) { if (s.empty()) return L""; int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), nullptr, 0); std::wstring w(n, 0); MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), &w[0], n); return w; }
std::string narrow(const std::wstring& w) { if (w.empty()) return ""; int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), nullptr, 0, nullptr, nullptr); std::string s(n, 0); WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), &s[0], n, nullptr, nullptr); return s; }

std::string quote(const std::string& in) {
  // Through UTF-16 and back, so a broken letter from another program can't break the line.
  std::string s = narrow(wide(in)), o = "\"";
  for (unsigned char c : s) { if (c == '"') o += "\\\""; else if (c == '\\') o += "\\\\"; else if (c < 0x20 || c == 0x7f) { char b[8]; snprintf(b, sizeof b, "\\u%04x", c); o += b; } else o += (char)c; }
  return o + "\"";
}
Out& Out::key(const char* k) { if (!first) b += ","; first = false; b += quote(k) + ":"; return *this; }
Out& Out::s(const char* k, const std::string& v) { key(k); b += quote(v); return *this; }
Out& Out::n(const char* k, double v) { key(k); char t[40]; snprintf(t, sizeof t, "%.6g", std::isfinite(v) ? v : 0.0); b += t; return *this; }
Out& Out::i(const char* k, long long v) { key(k); b += std::to_string(v); return *this; }
Out& Out::yes(const char* k, bool v) { key(k); b += v ? "true" : "false"; return *this; }
Out& Out::raw(const char* k, const std::string& v) { key(k); b += v; return *this; }

namespace {
  struct Reader {
    const std::string& s; size_t i = 0;
    void space() { while (i < s.size() && strchr(" \t\r\n", s[i])) i++; }
    bool is(char c) { space(); if (i < s.size() && s[i] == c) { i++; return true; } return false; }
    bool hex(unsigned& v) { if (i + 4 > s.size()) return false; v = (unsigned)strtoul(s.substr(i, 4).c_str(), nullptr, 16); i += 4; return true; }
    bool string(std::string& out) {
      if (!is('"')) return false; out.clear(); std::wstring w; auto flush = [&] { if (!w.empty()) { out += narrow(w); w.clear(); } };
      while (i < s.size()) {
        char c = s[i++]; if (c == '"') { flush(); return true; }
        if (c != '\\') { flush(); out += c; continue; }
        if (i >= s.size()) return false; char e = s[i++]; unsigned v;
        // Two halves of one letter arrive as two escapes, so they are kept together until something else follows.
        if (e == 'u') { if (!hex(v)) return false; w += (wchar_t)v; continue; }
        flush(); out += e == 'n' ? '\n' : e == 't' ? '\t' : e == 'r' ? '\r' : e == 'b' ? '\b' : e == 'f' ? '\f' : e;
      }
      return false;
    }
  };
}
bool Json::parse(const std::string& line, Json& o) {
  Reader r{line}; if (!r.is('{')) return false; if (r.is('}')) return true;
  do {
    std::string k, v; if (!r.string(k) || !r.is(':')) return false; r.space(); if (r.i >= line.size()) return false; char c = line[r.i];
    if (c == '"') { if (!r.string(v)) return false; o.text[k] = v; }
    else { size_t from = r.i; while (r.i < line.size() && !strchr(",} ", line[r.i])) r.i++; v = line.substr(from, r.i - from); if (v == "true") o.number[k] = 1; else if (v == "false") o.number[k] = 0; else if (v != "null") { if (v.empty() || !strchr("-0123456789", v[0])) return false; o.number[k] = atof(v.c_str()); } }
  } while (r.is(','));
  return r.is('}');
}
std::vector<std::string> selfTestText() {
  std::vector<std::string> bad; Json j; std::string odd = "a \"b\" \\ \n\t \xF0\x9F\x8E\xB5 \xC3\xA9";
  if (!Json::parse(Out().s("x", odd).n("n", -2.5).yes("y", true).done(), j) || j.s("x") != odd || j.n("n") != -2.5 || j.n("y") != 1) bad.push_back("text changed on the way");
  Json k; if (!Json::parse("{\"x\":\"\\ud83c\\udfb5\\u00e9\", \"id\" : 7 , \"z\":null}", k) || k.s("x") != "\xF0\x9F\x8E\xB5\xC3\xA9" || k.n("id") != 7) bad.push_back("escapes read wrongly");
  for (const char* x : {"", "{", "{\"a\"", "[1]", "{\"a\":}", "{\"a\":\"b}"}) { Json q; if (Json::parse(x, q)) bad.push_back(std::string("accepted ") + x); }
  return bad;
}
