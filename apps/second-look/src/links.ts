import type { Source } from "./types.ts";

const LINK = /\[((?:[^\[\]]|\[[^\]]*\])+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/g;
const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]+`)/;

/** Two addresses for the same page should match even if one has a tracking tag, a trailing slash or "www". */
export function sameKey(url: string): string {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/.test(k)) u.searchParams.delete(k);
    let path = u.pathname.replace(/\/+$/, "");
    try { path = decodeURIComponent(path); } catch { /* keep it as it is */ }
    return `${u.hostname.replace(/^www\./, "")}${path}${u.search}`;
  } catch { return url; }
}
export const urlsIn = (text: string) => [...text.matchAll(/https?:\/\/[^\s<>"'\])]+/g)].map((m) => m[0].replace(/[.,;:!?]+$/, ""));

export interface Pages { /** Pages Claude asked to open. */ opened: string[]; /** Pages listed in search results. */ found: string[]; /** Sources of earlier answers in the conversation. */ earlier?: Source[]; /** Links the reader supplied. */ given?: string[] }
/** Keeps only links to pages that really came up, and lists the pages the answer cites. */
export function checkLinks(text: string, p: Pages): { text: string; sources: Source[]; removed: number } {
  const opened = new Set([...p.opened, ...(p.earlier ?? []).filter((s) => s.opened).map((s) => s.url)].map(sameKey));
  const used = new Set([...opened, ...[...p.found, ...(p.earlier ?? []).map((s) => s.url)].map(sameKey)]), given = new Set((p.given ?? []).map(sameKey));
  const sources = new Map<string, Source>(); let removed = 0;
  const out = text.split(CODE).map((part, i) => (i % 2 ? part : part.replace(LINK, (whole, label: string, url: string) => {
    const k = sameKey(url);
    if (!used.has(k)) { if (given.has(k)) return whole; removed++; return label; }
    if (!sources.has(k)) sources.set(k, { url, label: label.replace(/[*_`]/g, "").trim().slice(0, 160), opened: opened.has(k) });
    return whole;
  }))).join("");
  return { text: out, sources: [...sources.values()], removed };
}
