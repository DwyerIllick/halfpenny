import type { AnswerItem, BaseSettings, BaseThread, QuestionItem } from "@suite/desktop";

export type Settings = BaseSettings;
export interface Author { family: string; given: string }
/** What a scholarly database said about a paper. Nothing here is ever written by Claude. */
export interface Found {
  doi?: string; arxiv?: string; pmid?: string; pmcid?: string;
  title: string; authors: Author[]; year: number | null; venue: string; volume?: string; issue?: string; pages?: string;
  /** Kinds of publication as the databases label them, in lower case. */
  labels: string[];
  abstract: string; url: string; sources: string[]; cited: number | null; preprint: boolean; retracted: boolean;
  /** The license the database reports for the open copy, when there is one. */
  license?: string;
  /** Europe PMC holds this paper in its open-access collection. */
  openFull?: boolean;
  /** Its number at OpenAlex, which is how citations are followed. */
  work?: string;
  /** DOIs of other versions of the same paper, such as the preprint of a journal article. */
  versions?: string[];
  /** The journal published an expression of concern, a formal warning that is short of a retraction. */
  concern?: boolean;
}
/** A passage copied from the paper, checked in code, with a little of the text around it. */
export interface Quote { text: string; before: string; after: string; from: "title" | "abstract" | "full text"; section?: string }
export interface Cell { value: string; quotes: Quote[]; /** Set when the value is a label from a database instead of a passage. */ label?: string; /** Number of people or things studied, for sorting. */ n?: number; /** What n counts. */ unit?: Unit }
export type Unit = "people" | "animals" | "studies" | "other";
export interface Paper extends Found {
  id: string;
  read: "none" | "abstract" | "full";
  state: "waiting" | "reading" | "done" | "failed";
  /** null means the text was read and no checked passage was found. Missing means it hasn't been read for this column. */
  cells: Record<string, Cell | null>;
  hidden?: boolean;
  /** The reader added it from the list of found papers, so it is never taken out for being off topic. */
  picked?: boolean;
  /** The text that was read is the authors' copy on arXiv, while the citation is the published version. */
  copy?: "arXiv";
  /** The reader's own PDF. */
  own?: { file: string; matched: boolean };
}
export interface Column { id: string; title: string; ask: string; own?: boolean }
/** Where a found paper came from. "cites" means it cites that study, "cited" means that study cites it. */
export type How = "search" | "cites" | "cited" | "similar" | "new";
export interface Origin { how: How; /** The study in the table it is connected to. */ paper?: string }
export type Verdict = "keep" | "maybe" | "out";
/** A paper that was found but isn't in the table. */
export interface Candidate extends Found {
  id: string;
  from: Origin[];
  verdict?: Verdict;
  why?: string;
  /** The rule that ruled it out: "i1" is the first rule for including and "x1" the first for leaving out. */
  rule?: string;
  /** Found while the reader was away, and not looked at yet. */
  fresh?: boolean;
  /** The reader changed the verdict. */
  byReader?: boolean;
  /** Its number in the table, once it was added. */
  added?: string;
}
export interface Rules { include: string[]; exclude: string[] }
/** One wide search, counted the way a systematic review reports it. */
export interface Wide extends Rules {
  when: number; queries: string[]; sources: string[]; down: string[];
  records: number; unique: number; /** Already in the table. */ known: number; /** No abstract to judge. */ short: number; /** Beyond the number the reader chose. */ beyond: number;
}
export interface Pool { last: number; items: Candidate[]; wide?: Wide }
/** What the interface needs to know about the pool without being sent all of it. */
export interface PoolNote { rev: number; total: number; keep: number; maybe: number; out: number; unjudged: number; fresh: number }
export interface Watch { since: number; last: number; seen: string[] }
/** A study the reader kept for later, with a copy of what was known about it. */
export interface Saved { id: string; when: number; paper: Paper; from: { id: string; title: string } }
export type Phase = "quick" | "deep" | "reply";
export type Answer = AnswerItem & { phase: Phase };
export interface Strength { level: "strong" | "moderate" | "limited" | "very limited"; summary: string }
export interface Thread extends BaseThread {
  /** A chat about the app itself, with no studies. */
  talk?: boolean;
  items: (QuestionItem | Answer)[];
  /** The statement each study is judged against. */
  claim: string;
  papers: Paper[];
  columns: Column[];
  /** What is happening to the table right now, or empty. */
  progress: string;
  search: { records: number; unique: number; sources: string[]; down: string[]; /** OpenAlex's free searches for the day ran out. */ spent?: boolean; /** No database could be asked about retractions. */ unchecked?: boolean };
  field?: string;
  queries?: string[];
  /** Answers come only from studies the reader had saved. */
  saved?: boolean;
  /** The studies the fuller answer was written from. */
  wrote?: string[];
  /** Which studies in the table each pooled analysis in the table cites. */
  overlap?: Record<string, string[]>;
  pool?: PoolNote;
  rules?: Rules;
  watch?: Watch;
  /** Something the reader should know that happened while they were away. */
  notice?: string;
  strength?: Strength;
  /** Why the last change to the table failed, in plain words. */
  problem?: string;
  /** The last paper number used, so numbers are never reused. */
  last: number;
}
export interface Section { title: string; text: string }
