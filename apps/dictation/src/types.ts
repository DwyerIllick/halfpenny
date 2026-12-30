import type { BaseSettings } from "@suite/desktop";
export const KINDS = ["messages", "work", "email", "code", "other"] as const;
export type Kind = (typeof KINDS)[number];
/** full: complete sentences. casual: no period at the very end. lower: small letters, light punctuation. plain: no lists or layout added. */
export const STYLES = ["full", "casual", "lower", "plain"] as const;
export type Style = (typeof STYLES)[number];
export const HOLD_KEYS = ["rightOption", "rightCommand", "rightControl", "rightShift", "leftControl", "fn"] as const;
/** The keys that do no harm when held on Windows. There, "rightOption" is Right Alt. */
export const WINDOWS_KEYS = ["rightOption", "rightControl", "leftControl"] as const;
export type HoldKey = (typeof HOLD_KEYS)[number];
export interface Settings extends BaseSettings {
  /** "ask" until the person chooses. Nothing is sent to Claude unless this is "claude". */
  cleanup: "ask" | "local" | "claude";
  /** Off types what was heard, with only spoken punctuation, snippets and the dictionary applied. */
  tidy: boolean;
  dictateKey: HoldKey; commandKey: HoldKey | "none";
  model: "fast" | "accurate"; keep: boolean; saveAudio: boolean; login: boolean;
  /** Keep a thin line at the bottom of the screen between recordings. */
  line: boolean;
  /** The person has tried both ways of using the key, or chose to skip that. */
  learned: boolean;
  styles: Record<Kind, Style>;
}
/** `heard` lists wrong spellings the speech model tends to produce for this word. */
export interface Word { word: string; heard: string[] }
export interface Snippet { say: string; text: string }
export interface Entry {
  id: string; when: number; what: "dictation" | "command" | "file"; /** The name of an audio file that was dropped on the app. */ file?: string; raw: string; text: string; app: string; kind: Kind;
  /** Which version was typed, and why it wasn't Claude's when it could have been. */
  by: "local" | "claude"; note?: string;
  /** Where the text went. */
  went: "inserted" | "copied" | "kept"; seconds: number; tookMs: number; audio?: boolean; /** The audio file broke off before its end. */ damaged?: boolean;
}
