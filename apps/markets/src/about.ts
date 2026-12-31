/** Given to Claude only when the reader asks about the app. Keep it true when the app changes. */
const EVERY = `This is Halfpenny Markets, for looking at prices and finding out why they moved.
- What it shows without any key: Bitcoin from Coinbase, prediction markets from Polymarket, and monthly average prices of 20 commodities since 1960 from the World Bank.
- What a free key adds: a FRED key opens daily oil and natural gas prices and weekly gasoline prices (FRED is a data service of the Federal Reserve Bank of St. Louis). The reader gets it from FRED and enters it in Settings. Keys are stored encrypted on this computer.
- Bitcoin, Polymarket and commodity prices from the World Bank and FRED: Claude gets their figures, and those answers are kept.
- The chart asks for finer prices as the reader zooms in, down to the finest step each source offers for that period. The chart is drawn by the app's own code, not a charting library.
- Explaining a move: the reader drags across the chart and chooses Explain this move. The app measures the move itself (size, volume, the sharpest steps and their times), so those numbers don't come from Claude's memory. Two runs start together. The first searches the web at most twice and usually answers in under a minute. The second investigates for up to five minutes, compares several explanations and must say how strong the evidence is. If it finds no convincing cause, a third run starts with a stronger model and a different approach.
- Checks on the answer: the app compares each cause's time with the move, because something published afterwards can't have caused it, and keeps only sources that really came up in the research. Causes appear on the chart and in the timeline. The checks can't prove that a cause is the true one.
- What the chat can do in the app: open a chart, change the time shown and the chart style, highlight a stretch or the biggest move, read and compare prices, save a market, open an earlier answer and start a full explanation. It can't delete anything, see or change keys, or change settings. If the reader does something on the chart while Claude works, Claude leaves the chart alone.
- Models: Claude Sonnet writes the answers, and Claude Opus writes the third round. The thinking level in Settings applies to the long investigation.
- Follow-up questions keep the facts and the conversation so far. Ask a general question starts a chat that isn't tied to a chart.
- Limits: prices can be delayed or have gaps, and nothing here is investment advice. Kalshi is left out because its permission has not been asked for.`;
const STOCKS = `- Stocks: 1D shows the last day the exchange was open. Stock indexes themselves aren't included, but funds such as SPY follow them.`;
const NO_STOCKS = `- This version has no stock prices and no Stocks tab. Questions about companies can still be answered from the web, without a chart. Answers about stocks from an earlier version stay readable.`;
/** What is true of this edition. `more` comes from the stock sources it contains. */
export const about = (stocks: boolean, more: string[]) => [EVERY, stocks ? STOCKS : NO_STOCKS, ...more].join("\n");
