// Stock prices from Tiingo, with each reader's own free key. build.mjs leaves this file out unless SUITE_TIINGO is 1.
// Tiingo's terms (tiingo.com/tos, 1.7(d)(ii)) want a licence for any use of its data in connection with AI products that a person offers to others,
// whatever the plan. This app is one, so no version for other people may contain this before Tiingo has agreed in writing.
// 1.6(a) allows a free account's prices only in memory: see keep.ts. 1.7(b) lets an AI read them only when it doesn't learn from them: see blind.ts.
import { tiingo, type Tiingo } from "@suite/market-data";
import type { Extra, KeyForm, Keys } from "./sources.ts";

const ABOUT = `- A free Tiingo key opens US stocks and funds, and funds that follow gold, oil and other commodities. Tiingo is a company that supplies market data.
- Tiingo's stock prices: official daily prices arrive in the evening, and until then the day's candle is Tiingo's own estimate. Candles of a minute to an hour are worked out by Tiingo from several exchanges, so they can differ slightly from the official price, and they don't reach back as far as daily prices. Prices are in today's shares, so a stock split doesn't look like a crash. Dividends are not taken out. A free account can load about 50 things an hour, so the app keeps what it loaded in memory and doesn't ask twice.
- Tiingo's rules for free accounts: its prices, and answers worked out from them, may not be stored after the app closes, and an AI may read them only if it doesn't learn from them. So by default Claude is told only which stock and which dates the reader highlighted, and looks the figures up on the web. Those answers are kept. In Settings the reader can let Claude read the prices, after turning off "Help improve Claude" in Claude's own privacy settings. Those answers have exact figures, and the app deletes them when it closes. The question and the dates stay, and one button explains the move again.`;

/** `base` is for tests, which use a stand-in for the service. */
export function withTiingo(base?: string): Extra {
  const at = base ? { base } : {}; let now: Tiingo | null = null;
  return {
    env: { tiingo: "TIINGO_KEY" },
    sources(k) { now = k.tiingo ? tiingo(k.tiingo, at) : null; return now ? { stocks: [now.stocks], commodities: [now.funds] } : {}; },
    form: (k: Keys): KeyForm => ({
    id: "tiingo", name: "Tiingo", have: !!k.tiingo, opens: "Prices of US stocks and funds, and of funds that follow gold, oil and other commodities.",
    steps: [{ text: "Create a free account with Tiingo, a company that supplies market data.", url: "https://www.tiingo.com/", link: "Open Tiingo" }, { text: "When you are signed in there, open the page with your API token, which is Tiingo's name for a key.", url: "https://www.tiingo.com/account/api/token", link: "Open the page with my key" }, { text: "Copy it and paste it here." }],
    fields: [{ name: "tiingo", label: "Tiingo key" }],
    note: "A free Tiingo account is for your own personal use. It can load about 50 things an hour and 500 different stocks a month, which is plenty for looking around. Read",
    terms: { url: "https://www.tiingo.com/tos", text: "Tiingo's terms of use" },
      stocks: true,
      consent: { title: "Let Claude read Tiingo's prices", before: "Tiingo allows this only when the AI doesn't learn from what it reads. Before you turn this on, open ", url: "https://claude.ai/settings/data-privacy-controls", link: "Claude's privacy settings", after: " and check that “Help improve Claude” is off. Answers then have exact figures, but the app has to delete them when it closes. While this is off, Claude knows only the stock and the dates, finds the figures on the web, and those answers are kept." },
    }),
    async check(k: Keys) { if (k.tiingo) await tiingo(k.tiingo, at).check(); },
    forget() { now?.forget(); },
    hidden: "Tiingo, where the stock prices come from, allows this only after the reader has agreed to its conditions, and they haven't. The reader sees the figures on the chart, but you can't. Find this on the web instead, and say where each figure comes from. If the reader wants exact figures from you, they can turn on “Let Claude read Tiingo's prices” in Settings.",
    refused: "This conversation has prices from Tiingo in it, and Claude may not read those while “Let Claude read Tiingo's prices” is off in Settings.",
    about: ABOUT,
  };
}
/** The name main.ts uses, which stays in the program when this file is left out. */
export { withTiingo as source };
