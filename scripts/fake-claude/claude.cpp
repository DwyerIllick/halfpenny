// Tests on Windows only. The app looks for claude.exe, so this runs the script named "claude" in the folder above with Node,
// and takes it along when it is ended.
#include <windows.h>
#include <string>
int wmain() {
  wchar_t me[2048]; GetModuleFileNameW(nullptr, me, 2048); std::wstring p(me); p.resize(p.find_last_of(L'\\')); p.resize(p.find_last_of(L'\\'));
  const wchar_t* c = GetCommandLineW(); if (*c == L'"') { c++; while (*c && *c != L'"') c++; if (*c) c++; } else while (*c && *c != L' ') c++;
  std::wstring line = L"node \"" + p + L"\\claude\"" + c; STARTUPINFOW s{sizeof s}; PROCESS_INFORMATION i{}; s.dwFlags = STARTF_USESTDHANDLES; s.hStdInput = GetStdHandle(STD_INPUT_HANDLE); s.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE); s.hStdError = GetStdHandle(STD_ERROR_HANDLE);
  for (HANDLE h : {s.hStdInput, s.hStdOutput, s.hStdError}) if (h) SetHandleInformation(h, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
  HANDLE job = CreateJobObjectW(nullptr, nullptr); JOBOBJECT_EXTENDED_LIMIT_INFORMATION l{}; l.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE; SetInformationJobObject(job, JobObjectExtendedLimitInformation, &l, sizeof l);
  // This program joins first, so Node is in from its first moment and can never be left behind.
  AssignProcessToJobObject(job, GetCurrentProcess());
  if (!CreateProcessW(nullptr, &line[0], nullptr, nullptr, TRUE, CREATE_NO_WINDOW, nullptr, nullptr, &s, &i)) return 99;
  WaitForSingleObject(i.hProcess, INFINITE); DWORD r = 98; GetExitCodeProcess(i.hProcess, &r); return (int)r;
}
