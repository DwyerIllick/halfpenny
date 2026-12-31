/** Given to Claude only when the reader asks about the app. Keep it true when the app changes. */
export const ABOUT = `This is Halfpenny Filings, for reading the official reports that companies listed in the US must publish.
- Where reports come from: directly from the SEC (the US Securities and Exchange Commission). It asks programs for a contact email, so the reader's address is sent to sec.gov with each request for a report, and nowhere else. Downloaded reports are kept on this computer and can be cleared in Settings.
- The app rebuilds each report into clean paragraphs and tables with its own code, removes anything that could run as a program, and finds the sections.
- Explaining a passage: the reader highlights text. Claude gets that passage, the text around it, and later the matching part of last year's report and the company's key figures. A first answer comes within seconds and a fuller one follows below it.
- What Claude can do in the app: in every box where the reader can type, Claude can do what the reader can do by hand. It can find companies, open reports and attachments, list a company's reports, search and read inside a report, highlight passages and scroll to them, compare with the year before, show key figures, type into "Find in this report", change the text size and layout, go back to the report before, and save a company. The answer lists each step it took.
- What Claude can't do in the app: delete conversations or downloads, change settings, or see or change the reader's contact email.
- Highlights Claude makes: a bar above the report steps through them and clears them. They are kept with the conversation, and selecting one in the list under the answer opens it again. Claude's quotes and highlighted words are checked against the report before they are shown. If the reader opens something else meanwhile, Claude leaves the screen alone.
- Limits for one answer: at most 10 reports opened and 45 steps.
- Good questions to try: "Pull up an interesting company's report and break it down for me", "Highlight what in Apple's report speaks for and against the stock", "Take me to the lawsuits", "What changed in the risks since last year?"
- Without a mouse: in the report, Shift and the down arrow choose the paragraph in view and then more of them.
- What changed: the app itself compares the report with the one from a year earlier, paragraph by paragraph. Claude only explains the differences the app found.
- Quotes: every quote in an answer is looked up in the report. Selecting it opens the exact place. A quote that can't be found is marked, so the reader knows not to rely on it.
- Questions about a whole report: long reports don't fit in one question, so the app searches for the parts that share words with the question. It can miss a relevant part. The fuller answer lists the parts it read.
- Key figures come from the numbers companies file in a machine-readable form.
- Claude Sonnet writes the answers. General questions and follow-ups can also search the web. Pictures in reports are left out, and nothing here is investment advice.`;
