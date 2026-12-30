import { exposeSuite } from "@suite/desktop/preload";
// CUSTOMIZE.md describes each call.
exposeSuite({
  calls: ["now", "wake", "sleep", "tell", "stop-task", "forget", "sign-in", "cancel-sign-in", "sign-out", "open-page", "realms", "accept-invitation", "find-here", "check", "report", "get-translator", "stop-translator", "remove-translator", "skills", "skill", "turn-skill", "delete-skill", "resume-claude"],
  events: ["status", "log", "state", "frame", "claude-use", "worlds", "sign-in", "skills", "translator"],
});
