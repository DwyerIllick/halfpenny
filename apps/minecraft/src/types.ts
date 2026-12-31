export type Voice = "friendly" | "calm" | "cheerful" | "dry" | "formal";
export interface Personality { name: string; voice: Voice; chatter: "quiet" | "normal" | "chatty"; care: "careful" | "normal" | "bold"; likes: string; notes: string; owner: string }
/** The agent applies these in code: agent/src/permissions.js and agent/src/body/fight_guard.js. */
export interface Permissions { who: "anyone" | "blocked" | "allowed"; blocked: string[]; allowed: string[]; fightPlayers: boolean }

export type Place =
  | { kind: "lan" | "server"; name: string; host: string; port: number }
  | { kind: "realm"; name: string; realm: string };

export interface Settings {
  /** Standing wishes about how it talks. Edited under Personalization. */
  preferences?: string;
  /** Which Minecraft version to speak. "auto" matches the world. */
  gameVersion: string;
  thinking: "low" | "medium" | "high";
  account: "offline" | "microsoft";
  offlineName: string;
  personality: Personality;
  permissions: Permissions;
  view: boolean;
  /** Whether it may look things up on the web when somebody asks. */
  webSearch: boolean;
  /** The most questions to Claude in one hour. 0 means no limit. */
  hourly: number;
  recent: Place[];
}

export interface Trouble { title: string; help: string; /** A button that fixes it. */ fix?: "translator" }
export interface Translator { offered: boolean; installed: boolean; bytes: number | null; size: number; reach: string }
export interface Status {
  phase: "asleep" | "waking" | "awake" | "waiting";
  place: Place | null;
  /** Its name in the game, once it is in. */
  name: string;
  version: string;
  since: number;
  trouble: Trouble | null;
  /** What it is busy with while getting in. */
  step?: string;
  /** When the next try to get back in is, in the "waiting" phase. */
  retryAt: number | null;
}

export type LogKind = "heard" | "said" | "did" | "thought" | "refused" | "problem" | "app";
export interface LogEntry { at: number; kind: LogKind; text: string; who?: string; whisper?: boolean; ignored?: boolean }

export interface ClaudeUse { session: number; today: number; hour: number; hourly: number; waiting: number; pausedUntil: number | null; why: string }

export interface SkillInfo { name: string; description: string; author: string; origin: string; kind: "builtin" | "code"; enabled: boolean; runs: number; worked: number; needsWork: boolean; changed: string }
