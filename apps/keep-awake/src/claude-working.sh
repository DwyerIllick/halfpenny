#!/bin/sh
# Claude Code runs this when it starts working (on) and when it stops (off). It keeps an empty file named after the session, and nothing else.
# It says nothing and never fails, so it can't get in Claude's way.
exec 2>/dev/null
d="${0%/*}/working"; [ -d "$d" ] || { cat >/dev/null; exit 0; }
s=$(grep -aoE '"session_id"[[:space:]]*:[[:space:]]*"[A-Za-z0-9_-]{1,100}"' | sed -n '1s/.*"\([^"]*\)"$/\1/p')
[ -n "$s" ] || exit 0
case "$1" in on) : > "$d/$s.session" ;; off) rm -f "$d/$s.session" ;; esac
exit 0
