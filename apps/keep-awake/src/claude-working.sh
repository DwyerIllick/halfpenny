#!/bin/sh
# Claude Code runs this when it starts working (on) and when it stops (off). It keeps a small file named after the session, which holds
# the number of the Claude Code program, so that the app can tell when that program is gone. It keeps nothing else.
# It says nothing and never fails, so it can't get in Claude's way.
exec 2>/dev/null
h="${0%/*}"; d="$h/working"; [ -d "$d" ] || { cat >/dev/null; exit 0; }
s=$(grep -aoE '"session_id"[[:space:]]*:[[:space:]]*"[A-Za-z0-9_-]{1,100}"' | sed -n '1s/.*"\([^"]*\)"$/\1/p')
[ -n "$s" ] || exit 0
f="$d/$s.session"
case "$1" in
off) rm -f "$f" ;;
on)
  p=; read -r p < "$f"; case "$p" in *[!0-9]*) p= ;; esac
  if [ -z "$p" ] || ! kill -0 "$p"; then
    # Claude Code starts this through a shell, which is over in a moment, so the first program above that isn't a shell is the one.
    p=$PPID; n=0
    while [ $n -lt 5 ]; do
      set -- $(ps -o ppid=,comm= -p "$p"); c="${2##*/}"
      case "${c#-}" in sh|bash|zsh|dash|ksh|fish|env) p=$1 ;; *) break ;; esac
      n=$((n+1))
    done
    [ -n "$1" ] && [ "$p" -gt 1 ] || p=
  fi
  printf '%s\n' "$p" > "$f"
  # If the app was ended, for example by a crash, it comes back without a window.
  { IFS= read -r a; IFS= read -r e; } < "$h/stay" || exit 0
  case "$(ps -o comm= -p "$a")" in *"${e##*/}"*) exit 0 ;; esac
  [ -x "$e" ] || exit 0
  ( env -i HOME="$HOME" USER="$USER" LOGNAME="$LOGNAME" TMPDIR="$TMPDIR" LANG="$LANG" PATH=/usr/bin:/bin:/usr/sbin:/sbin ${CLAUDE_CONFIG_DIR:+CLAUDE_CONFIG_DIR="$CLAUDE_CONFIG_DIR"} \
    ${SUITE_QUIET:+SUITE_QUIET="$SUITE_QUIET"} ${SUITE_REAL_POWER:+SUITE_REAL_POWER="$SUITE_REAL_POWER"} ${SUITE_LID:+SUITE_LID="$SUITE_LID"} ${SUITE_STAY:+SUITE_STAY="$SUITE_STAY"} ${SUITE_DATA_DIR:+SUITE_DATA_DIR="$SUITE_DATA_DIR"} \
    nohup "$e" --background </dev/null >/dev/null & ) ;;
esac
exit 0
