// The small program Claude Code runs on Windows when it starts working (on) and stops (off). It keeps a small file named after the
// session beside itself, with the number of the Claude Code program in it, and nothing else. As "guard" it waits until the app has ended and then puts the lid setting back.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <tlhelp32.h>
#include <powrprof.h>
#include <powersetting.h>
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
/** Claude Code may start this through a shell, which is over in a moment, so the first program above that isn't a shell is the one. */
static DWORD claude(void) {
  static const wchar_t *shells[] = {L"cmd.exe", L"powershell.exe", L"pwsh.exe", L"bash.exe", L"sh.exe"};
  static struct { DWORD id, up; wchar_t name[64]; } all[8192]; int n = 0; DWORD id = GetCurrentProcessId(); PROCESSENTRY32W e = {sizeof e};
  HANDLE s = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0); if (s == INVALID_HANDLE_VALUE) return 0;
  for (BOOL ok = Process32FirstW(s, &e); ok && n < 8192; ok = Process32NextW(s, &e)) { all[n].id = e.th32ProcessID; all[n].up = e.th32ParentProcessID; wcsncpy_s(all[n].name, 64, e.szExeFile, _TRUNCATE); n++; }
  CloseHandle(s);
  for (int round = 0; round < 6; round++) {
    int i = 0; while (i < n && all[i].id != id) i++; if (i == n) return 0;
    if (round) { int shell = 0; for (int k = 0; k < 5; k++) shell |= !_wcsicmp(all[i].name, shells[k]); if (!shell) return id; }
    id = all[i].up;
  }
  return 0;
}
static int alive(DWORD id) { HANDLE h = id ? OpenProcess(SYNCHRONIZE, FALSE, id) : NULL; if (!h) return 0; int r = WaitForSingleObject(h, 0) == WAIT_TIMEOUT; CloseHandle(h); return r; }
static void start(const wchar_t *exe) {
  wchar_t line[1200]; _snwprintf_s(line, 1200, _TRUNCATE, L"\"%s\" --background", exe); SetEnvironmentVariableW(L"ELECTRON_RUN_AS_NODE", NULL); STARTUPINFOW s = {sizeof s}; PROCESS_INFORMATION p; const DWORD how = DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP;
  // Claude Code may end everything that a hook started. Stepping out of its group isn't always allowed.
  if (CreateProcessW(exe, line, NULL, NULL, FALSE, how | CREATE_BREAKAWAY_FROM_JOB, NULL, NULL, &s, &p) || CreateProcessW(exe, line, NULL, NULL, FALSE, how, NULL, NULL, &s, &p)) { CloseHandle(p.hThread); CloseHandle(p.hProcess); }
}
/** If the app was ended, for example by a crash, it comes back without a window. The file holds its number and where it is. */
static void bring_back(const wchar_t *file) {
  char text[2048]; DWORD n = 0; HANDLE f = CreateFileW(file, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, 0, NULL); if (f == INVALID_HANDLE_VALUE) return;
  if (!ReadFile(f, text, sizeof text - 1, &n, NULL)) n = 0; CloseHandle(f); text[n] = 0; char *at = strchr(text, '\n'); if (!at) return; char *end = strchr(++at, '\n'); if (end) *end = 0;
  wchar_t exe[1024], now[1024] = L""; if (!MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, at, -1, exe, 1024) || GetFileAttributesW(exe) == INVALID_FILE_ATTRIBUTES) return;
  DWORD size = 1024; HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, strtoul(text, NULL, 10));
  if (h) { int same = WaitForSingleObject(h, 0) == WAIT_TIMEOUT && QueryFullProcessImageNameW(h, 0, now, &size) && !_wcsicmp(now, exe); CloseHandle(h); if (same) return; }
  start(exe);
}
static volatile LONG lid = -1; static HANDLE told;
static ULONG CALLBACK heard(PVOID x, ULONG type, PVOID setting) { (void)x; POWERBROADCAST_SETTING *s = (POWERBROADCAST_SETTING *)setting; if (type == PBT_POWERSETTINGCHANGE && s && s->DataLength >= 1) { lid = s->Data[0]; SetEvent(told); } return 0; }
/** 0 closed, 1 open, -1 there is none. */
static int lid_now(void) {
  static const GUID LID = {0xba3e0f4d, 0xb817, 0x4094, {0xa2, 0xd1, 0xd5, 0x63, 0x79, 0xe6, 0xa0, 0xf3}}; SYSTEM_POWER_CAPABILITIES has; if (!GetPwrCapabilities(&has) || !has.LidPresent) return -1;
  told = CreateEventW(NULL, TRUE, FALSE, NULL); DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS p = {heard, NULL}; HPOWERNOTIFY h = NULL; if (PowerSettingRegisterNotification(&LID, DEVICE_NOTIFY_CALLBACK, &p, &h)) return -1;
  WaitForSingleObject(told, 2000); PowerSettingUnregisterNotification(h); return lid;
}
/** Does what closing the lid would have done: 1 is sleep and 2 is hibernate. */
static int sleep_if_closed(int plugged, int battery) { SYSTEM_POWER_STATUS s; if (lid_now() != 0 || !GetSystemPowerStatus(&s)) return 0; int what = s.ACLineStatus == 0 ? battery : plugged; if (what == 1 || what == 2) SetSuspendState(what == 2, FALSE, FALSE); return 0; }
int wmain(int c, wchar_t **v) {
  if (c == 4 && !wcscmp(v[1], L"return")) { HANDLE h = OpenProcess(SYNCHRONIZE, FALSE, wcstoul(v[2], NULL, 10)); if (h) { WaitForSingleObject(h, 20000); CloseHandle(h); } start(v[3]); return 0; }
  if (c == 2 && !wcscmp(v[1], L"lid")) { printf("%d\n", lid_now()); return 0; }
  if (c == 4 && !wcscmp(v[1], L"sleep-if-closed")) return sleep_if_closed(_wtoi(v[2]), _wtoi(v[3]));
  if (c == 4 && !wcscmp(v[1], L"guard")) return guard(wcstoul(v[2], NULL, 10), v[3]);
  HANDLE in = GetStdHandle(STD_INPUT_HANDLE); DWORD n = 0, got; char rest[4096];
  while (n < CAP && ReadFile(in, buf + n, CAP - n, &got, NULL) && got) n += got;
  while (n == CAP && ReadFile(in, rest, sizeof rest, &got, NULL) && got) {}
  wchar_t id[128], path[1024]; if (c < 2 || !session(buf, n, id)) return 0;
  DWORD m = GetModuleFileNameW(NULL, path, 1024); if (!m || m >= 800) return 0; wchar_t *end = wcsrchr(path, L'\\'); if (!end) return 0;
  _snwprintf_s(end, 1024 - (end - path), _TRUNCATE, L"\\working\\%s.session", id);
  if (!wcscmp(v[1], L"on")) {
    HANDLE f = CreateFileW(path, GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (f != INVALID_HANDLE_VALUE) {
      char was[16] = ""; DWORD k = 0; if (!ReadFile(f, was, 15, &k, NULL)) k = 0; was[k] = 0; DWORD id = strtoul(was, NULL, 10); if (!alive(id)) id = claude();
      int w = id ? _snprintf_s(was, 16, _TRUNCATE, "%lu\n", id) : 0; SetFilePointer(f, 0, NULL, FILE_BEGIN); if (w > 0) WriteFile(f, was, (DWORD)w, &k, NULL); SetEndOfFile(f); FILETIME t; GetSystemTimeAsFileTime(&t); SetFileTime(f, NULL, NULL, &t); CloseHandle(f);
    }
    _snwprintf_s(end, 1024 - (end - path), _TRUNCATE, L"\\stay"); bring_back(path);
  }
  else if (!wcscmp(v[1], L"off")) DeleteFileW(path);
  return 0;
}
