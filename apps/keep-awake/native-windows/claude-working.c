// The small program Claude Code runs on Windows when it starts working (on) and stops (off). It keeps an empty file named after the
// session beside itself, and nothing else. As "guard" it waits until the app has ended and then puts the lid setting back.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>
#define CAP (1 << 20)
static char buf[CAP + 1];
static int plain(char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_'; }
/** The first "session_id":"..." in the message. It comes at the very beginning. */
static int session(const char *s, DWORD n, wchar_t *out) {
  static const char key[] = "\"session_id\""; const DWORD k = sizeof key - 1;
  for (DWORD i = 0; i + k < n; i++) {
    if (memcmp(s + i, key, k)) continue;
    DWORD j = i + k; while (j < n && (s[j] == ' ' || s[j] == ':' || s[j] == '\t' || s[j] == '\r' || s[j] == '\n')) j++;
    if (j >= n || s[j++] != '"') continue;
    int m = 0; while (j < n && plain(s[j]) && m < 100) out[m++] = (wchar_t)s[j++];
    if (m && j < n && s[j] == '"') { out[m] = 0; return 1; }
  }
  return 0;
}
static void cfg(const wchar_t *args) {
  wchar_t dir[MAX_PATH], line[600]; GetSystemDirectoryW(dir, MAX_PATH); _snwprintf_s(line, 600, _TRUNCATE, L"\"%s\\powercfg.exe\" %s", dir, args);
  STARTUPINFOW s = {sizeof s}; PROCESS_INFORMATION p; if (!CreateProcessW(NULL, line, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, NULL, &s, &p)) return;
  WaitForSingleObject(p.hProcess, 10000); CloseHandle(p.hThread); CloseHandle(p.hProcess);
}
static int guard(DWORD pid, const wchar_t *file) {
  HANDLE h = OpenProcess(SYNCHRONIZE, FALSE, pid); if (h) { WaitForSingleObject(h, INFINITE); CloseHandle(h); }
  Sleep(500); FILE *f = NULL; char plan[64] = ""; int a = -1, b = -1;
  if (_wfopen_s(&f, file, L"r") || !f) return 0; int got = fscanf_s(f, "%63s %d %d", plan, (unsigned)sizeof plan, &a, &b); fclose(f);
  if (got != 3 || strlen(plan) != 36 || a < 0 || a > 4 || b < 0 || b > 4) return 0; for (char *c = plan; *c; c++) if (!plain(*c)) return 0;
  wchar_t s[200];
  _snwprintf_s(s, 200, _TRUNCATE, L"/setacvalueindex %hs SUB_BUTTONS LIDACTION %d", plan, a); cfg(s); _snwprintf_s(s, 200, _TRUNCATE, L"/setdcvalueindex %hs SUB_BUTTONS LIDACTION %d", plan, b); cfg(s);
  // The app switches nobody to another plan, and neither does this: a plan that isn't in use keeps its values for later.
  HKEY k; wchar_t now[64] = L""; DWORD n = sizeof now; if (!RegOpenKeyExW(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Control\\Power\\User\\PowerSchemes", 0, KEY_READ, &k)) { RegGetValueW(k, NULL, L"ActivePowerScheme", RRF_RT_REG_SZ, NULL, now, &n); RegCloseKey(k); }
  wchar_t mine[64]; _snwprintf_s(mine, 64, _TRUNCATE, L"%hs", plan); if (!_wcsicmp(now, mine)) { _snwprintf_s(s, 200, _TRUNCATE, L"/setactive %hs", plan); cfg(s); }
  DeleteFileW(file); return 0;
}
int wmain(int c, wchar_t **v) {
  if (c == 4 && !wcscmp(v[1], L"guard")) return guard(wcstoul(v[2], NULL, 10), v[3]);
  HANDLE in = GetStdHandle(STD_INPUT_HANDLE); DWORD n = 0, got; char rest[4096];
  while (n < CAP && ReadFile(in, buf + n, CAP - n, &got, NULL) && got) n += got;
  while (n == CAP && ReadFile(in, rest, sizeof rest, &got, NULL) && got) {}
  wchar_t id[128], path[1024]; if (c < 2 || !session(buf, n, id)) return 0;
  DWORD m = GetModuleFileNameW(NULL, path, 1024); if (!m || m >= 800) return 0; wchar_t *end = wcsrchr(path, L'\\'); if (!end) return 0;
  _snwprintf_s(end, 1024 - (end - path), _TRUNCATE, L"\\working\\%s.session", id);
  if (!wcscmp(v[1], L"on")) { HANDLE f = CreateFileW(path, GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL); if (f != INVALID_HANDLE_VALUE) { FILETIME t; GetSystemTimeAsFileTime(&t); SetFileTime(f, NULL, NULL, &t); CloseHandle(f); } }
  else if (!wcscmp(v[1], L"off")) DeleteFileW(path);
  return 0;
}
