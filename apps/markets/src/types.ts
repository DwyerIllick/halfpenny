import type { AnswerItem, BaseSettings, BaseThread, QuestionItem } from "@suite/desktop";
import type { Findings, Phase } from "@suite/research";
import type { Instrument } from "@suite/market-data";
export interface Settings extends BaseSettings { zone: "local" | "UTC" | "America/New_York"; watch: Instrument[]; /** The reader confirmed that Claude doesn't learn from their chats, which some sources require before their prices may be given to Claude. */ claudeReads: boolean }
export type Answer = AnswerItem & { phase: Phase | "reply"; findings?: Findings | null;
  /** It used prices that may not be stored. */ restricted?: boolean;
  /** It was left out when the conversation was saved. */ gone?: boolean };
export interface Thread extends BaseThread {
  items: (QuestionItem | Answer)[];
  /** The title without figures from prices that may not be stored. */
  plainTitle?: string;
  /** Missing for general questions that aren't about a chart. */
  move?: { instrument: Instrument; from: number; to: number; viewFrom: number; viewTo: number; facts: string; change?: number; unit?: "%" | "points" | "$" };
}
