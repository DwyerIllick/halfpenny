import type { AnswerItem, BaseSettings, BaseThread, QuestionItem } from "@suite/desktop";
import type { Filing } from "./forms.ts";
import type { Cite } from "./quotes.ts";
import type { Company } from "./sec.ts";
export interface Settings extends BaseSettings { contact: string; saved: Company[]; recent: (Filing & { company: string })[] }
export type Phase = "first" | "more" | "reply";
/** A part of a filing that Claude was given, shown to the reader as "parts read". `side` is c for the open filing and e for the earlier one. */
export interface Read { side: "c" | "e"; block: number; title: string }
export type Answer = AnswerItem & { phase: Phase; /** What Claude wrote, before its quotes were checked and turned into links. */ raw?: string; cites?: Cite[]; read?: Read[] };
export interface Thread extends BaseThread {
  items: (QuestionItem | Answer)[];
  /** Missing for general general questions. */
  about?: { kind: "passage" | "report" | "changes"; filing: Filing; company: string; title: string; from?: number; to?: number; text?: string; where?: string; earlier?: Filing };
}
