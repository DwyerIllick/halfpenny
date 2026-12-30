import { net, protocol, shell, type WebContents } from "electron";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const SCHEME = "suite";
/** Call before the app is ready. */
export const registerScheme = () => protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

/**
 * The interface may have been rewritten by Customize, so it is treated as untrusted: it can load only its own files,
 * cannot contact any website, and can reach the computer only through the app's short list of allowed calls.
 */
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

/** Finds the file for a request, or null if the address points outside the folder. */
export function resolveIn(root: string, urlPath: string): string | null {
  let rel: string;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.includes("\0")) return null;
  const full = path.resolve(root, `.${path.posix.normalize(`/${rel}`)}`);
  return full.startsWith(path.resolve(root) + path.sep) ? full : null;
}

/** suite://app/… serves the interface in use, and suite://preview/… serves a change being tried out. */
export function serveUi(rootFor: (host: string) => string | null) {
  protocol.handle(SCHEME, async (req) => {
    const u = new URL(req.url), root = rootFor(u.hostname);
    const file = root && resolveIn(root, u.pathname === "/" ? "/index.html" : u.pathname);
    if (!file) return new Response("Not found", { status: 404 });
    try {
      const res = await net.fetch(pathToFileURL(file).href);
      const headers = new Headers(res.headers);
      headers.set("Content-Security-Policy", CSP);
      headers.set("Cache-Control", "no-store");
      return new Response(res.body, { status: res.status, headers });
    } catch { return new Response("Not found", { status: 404 }); }
  });
}

export function openLink(url: string) {
  try { if (["https:", "http:"].includes(new URL(url).protocol)) void shell.openExternal(url); } catch { /* not a link */ }
}
/** Links open in the user's browser, and the window itself never leaves the app. */
export function lockNavigation(wc: WebContents) {
  wc.setWindowOpenHandler(({ url }) => { openLink(url); return { action: "deny" }; });
  wc.on("will-navigate", (e, url) => { if (!url.startsWith(`${SCHEME}://`)) { e.preventDefault(); openLink(url); } });
}
