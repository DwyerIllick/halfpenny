import path from "node:path";
import { fileURLToPath } from "node:url";
import { goodText, startApp } from "@suite/desktop";
import { FileShelf } from "./attachments.ts";
import { ABOUT } from "./about.ts";
import { Chats } from "./chats.ts";
import { firstSystem, onlySystem, secondSystem } from "./prompts.ts";
import type { Settings, Thread } from "./types.ts";

const MAX_QUESTION = 60_000;
const question = (q: unknown) => { const text = goodText(q, MAX_QUESTION); if (!text) throw new Error("Type a question first."); return text; };

startApp<Settings, Thread>({
  dir: path.dirname(fileURLToPath(import.meta.url)), background: "#242c44", window: { width: 1240, height: 860 },
  defaults: () => ({ thinking: "medium" }),
  personal: { about: ABOUT, instructions: () => [
    { title: "First answer", when: "Used for the quick answer to every question.", system: firstSystem(), chat: true },
    { title: "Second answer", when: "Used for the researched answer below it. This is the version for medium thinking.", system: secondSystem("medium"), chat: false },
    { title: "Only answer", when: "Used when you turn research off for a question.", system: onlySystem(), chat: true },
  ] },
  setup(host) {
    const { threads, handle } = host, shelf = new FileShelf(host.data("files"));
    const used = () => new Set(threads.list().flatMap((t) => t.items.flatMap((i) => (i.type === "question" ? (i.files ?? []).map((f) => f.id) : []))));
    const remove = threads.remove.bind(threads);
    threads.remove = (id) => { remove(id); shelf.sweep(used()); };
    shelf.sweep(used(), false);

    const chats = new Chats({ threads, level: () => host.settings().thinking, load: shelf.load, claude: host.claude });

    handle("ask", (id, q, o: any) => chats.ask(typeof id === "string" ? id : null, question(q), o?.research !== false, shelf.take(o?.files)));
    handle("resend", (id, q) => chats.resend(String(id), question(q)));
    handle("deepen", (id, when) => chats.deepen(String(id), Number(when)));
    handle("rename-thread", (id, title) => { const t = goodText(title, 100); if (t) chats.rename(String(id), t); });
    handle("find-threads", (q) => chats.find(goodText(q, 200)));
    handle("attach", (name, bytes) => {
      if (!(bytes instanceof Uint8Array)) throw new Error("That file couldn't be read.");
      return shelf.add(path.basename(goodText(name, 200)) || "file", bytes);
    });
  },
});
