import { exposeSuite } from "@suite/desktop/preload";
// CUSTOMIZE.md describes each call.
exposeSuite({ calls: ["status", "set-auto", "set-manual", "allow-lid", "finish-setup", "remove-setup"], events: ["status"] });
