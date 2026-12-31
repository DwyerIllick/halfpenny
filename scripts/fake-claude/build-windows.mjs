// Makes the stand-ins for Claude Code that tests on Windows use.
import { cpSync, mkdirSync } from "node:fs"; import path from "node:path"; import { cl } from "../msvc.mjs"; import { root } from "../testing.mjs";
const here = import.meta.dirname, out = path.join(here, "out"); mkdirSync(out, { recursive: true }); cl(["/nologo", "/O1", "/MT", "/EHsc", "/utf-8", "/Fe:out\\claude.exe", "/Fo:out\\", "claude.cpp"], here);
for (const f of ["apps/second-look/test/fake", "apps/overview/test/fake", "apps/papers/test/claude"]) cpSync(path.join(out, "claude.exe"), path.join(root, f, "out", "claude.exe"));
