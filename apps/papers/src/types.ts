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
}
/** A passage copied from the paper, checked in code, with a little of the text around it. */
export interface Quote { text: string; before: string; after: string; from: "title" | "abstract" | "full text"; section?: string }
export interface Cell { value: string; quotes: Quote[]; /** Set when the value is a label from a database instead of a passage. */ label?: string; /** Number of people or things studied, for sorting. */ n?: number }
export interface Paper extends Found {
  id: string;
  read: "none" | "abstract" | "full";
  state: "waiting" | "reading" | "done" | "failed";
  /** null means the text was read and no checked passage was found. Missing means it hasn't been read for this column. */
  cells: Record<string, Cell | null>;
  hidden?: boolean;
  /** The reader's own PDF. */
  own?: { file: string; matched: boolean };
}
export interface Column { id: string; title: string; ask: string; own?: boolean }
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
  search: { records: number; unique: number; sources: string[]; down: string[] };
  strength?: Strength;
  /** Why the last change to the table failed, in plain words. */
  problem?: string;
  /** The last paper number used, so numbers are never reused. */
  last: number;
}
export interface Section { title: string; text: string }
