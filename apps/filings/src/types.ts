import type { AnswerItem, BaseSettings, BaseThread, QuestionItem } from "@suite/desktop";
import type { Filing } from "./forms.ts";
import type { Cite } from "./quotes.ts";
import type { Company } from "./sec.ts";
export interface Settings extends BaseSettings { contact: string; saved: Company[]; recent: (Filing & { company: string })[] }
export type Phase = "first" | "more" | "reply";
/** A part of a filing that Claude was given, shown to the reader as "parts read". `side` is the letter of the report. */
export interface Read { side: string; block: number; title: string }
/** A passage Claude marked in a report: whole paragraphs, or only `text` inside them. `to` is included. */
export interface Mark { side: string; from: number; to: number; text?: string; why: string }
/** A report used in a conversation. Quotes name it by its letter. */
export interface Doc { filing: Filing; doc: string; company: string; title: string }
export type Answer = AnswerItem & { phase: Phase; /** What Claude wrote, before its quotes were checked and turned into links. */ raw?: string; cites?: Cite[]; read?: Read[]; marks?: Mark[]; /** What the reader has to do before this can work. */ needs?: "contact" };
export interface Thread extends BaseThread {
  items: (QuestionItem | Answer)[];
  /** Reports opened in this conversation, by letter. The one it is about is c and the one from a year earlier is e. */
  docs?: Record<string, Doc>;
  /** Missing for general questions. */
  about?: { kind: "passage" | "report" | "changes"; filing: Filing; /** Missing when it is the report itself and not an attachment. */ doc?: string; company: string; title: string; from?: number; to?: number; text?: string; where?: string; earlier?: Filing };
}
