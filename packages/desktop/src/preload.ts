import { contextBridge, ipcRenderer, webUtils } from "electron";
const call = (name: string) => (...args: unknown[]) => ipcRenderer.invoke(name, ...args);
const on = (name: string) => (f: (x: unknown) => void) => { const h = (_: unknown, x: unknown) => f(x); ipcRenderer.on(name, h); return () => ipcRenderer.off(name, h); };
const camel = (s: string) => s.replace(/-(.)/g, (_, c: string) => c.toUpperCase());

/**
 * Everything the interface can do outside its own window. Each call "save-keys" becomes suite.saveKeys(), and each event
 * "pull" becomes suite.onPull(callback). The calls every app shares are included already.
 * A call in `files` takes files the person dropped on the window. Only a real dropped file has a path, so the interface can't name one itself.
 */
export function exposeSuite(own: { calls?: string[]; events?: string[]; files?: string[] } = {}) {
  const api: Record<string, unknown> = { ready: () => ipcRenderer.send("ui-ready") };
  for (const c of ["threads", "thread", "delete-thread", "stop", "settings", "save-settings", "claude", "connect-claude", "room", "edit-preferences", "instructions", "performed", ...(own.calls ?? [])]) api[camel(c)] = call(c);
  for (const e of ["thread", "usage", "preferences", "perform", ...(own.events ?? [])]) api[camel(`on-${e}`)] = on(e);
  for (const c of own.files ?? []) api[camel(c)] = (files: File[]) => ipcRenderer.invoke(c, Array.from(files, (f) => ({ name: f.name, path: webUtils.getPathForFile(f) })));
  api.customize = { make: call("cz-make"), stop: call("cz-stop"), preview: call("cz-preview"), keep: call("cz-keep"), discard: call("cz-discard"), use: call("cz-use"), list: call("cz-list"), onEvent: on("cz-event") };
  contextBridge.exposeInMainWorld("suite", api);
}
