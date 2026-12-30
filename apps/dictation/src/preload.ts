import { exposeSuite } from "@suite/desktop/preload";
// CUSTOMIZE.md describes each call.
exposeSuite({
  calls: ["status", "history", "entry", "delete-entry", "clear-history", "copy", "show-audio", "words", "save-words", "snippets", "save-snippets", "get-model", "stop-model", "remove-model", "ask-permission", "open-permission", "toggle", "indicator", "cancel-practice", "practice-open", "choose-files", "remove-file"],
  files: ["add-files"],
  events: ["status", "entry", "indicator", "level", "practice", "tap", "note", "written"],
});
