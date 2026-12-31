import { exposeSuite } from "@suite/desktop/preload";
// CUSTOMIZE.md describes each call.
exposeSuite({ calls: ["ask", "read-rest", "finish-answer", "add-column", "remove-column", "hide", "cite", "export-table", "add-pdf", "save-key", "remove-key", "rewrite", "suggest-rules", "search-widely", "found", "related", "add-found", "verdict", "seen-new", "watch", "dismiss", "saved", "save-study", "forget", "ask-saved", "export-saved"], events: ["saved"] });
