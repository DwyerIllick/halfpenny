import type { AnswerItem, BaseSettings, BaseThread, QuestionItem } from "@suite/desktop";
import type { ErrorKind } from "@suite/engine";
export type Settings = BaseSettings;
/** The text of an attached file is kept in its own file on disk, so conversations stay small. */
export interface Attachment { id: string; name: string; chars: number; pages?: number; cut: boolean }
export interface Question extends QuestionItem { research: boolean; when: number; files?: Attachment[] }
export interface Source { url: string; label: string; opened: boolean }
export interface Answer extends AnswerItem {
  phase: "first" | "second";
  errorKind?: ErrorKind;
  /** First answers only: why no second answer followed. */
  skipped?: "simple" | "off";
  /** Second answers only. */
  sources?: Source[];
  /** Links taken out because they didn't match any page found during the research. */
  removed?: number;
}
export interface Thread extends BaseThread { items: (Question | Answer)[] }
