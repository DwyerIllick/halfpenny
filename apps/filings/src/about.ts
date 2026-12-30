/** Given to Claude only when the reader asks about the app. Keep it true when the app changes. */
export const ABOUT = `This is Halfpenny Filings, for reading the official reports that companies listed in the US must publish.
- Where reports come from: directly from the SEC (the US Securities and Exchange Commission). It asks programs for a contact email, so the reader's address is sent to sec.gov with each request for a report, and nowhere else. Downloaded reports are kept on this computer and can be cleared in Settings.
- The app rebuilds each report into clean paragraphs and tables with its own code, removes anything that could run as a program, and finds the sections.
- Explaining a passage: the reader highlights text. Claude gets that passage, the text around it, and later the matching part of last year's report and the company's key figures. A first answer comes within seconds and a fuller one follows below it.
- What changed: the app itself compares the report with the one from a year earlier, paragraph by paragraph. Claude only explains the differences the app found.
- Quotes: every quote in an answer is looked up in the report. Selecting it opens the exact place. A quote that can't be found is marked, so the reader knows not to rely on it.
- Questions about a whole report: long reports don't fit in one question, so the app searches for the parts that share words with the question. It can miss a relevant part. The fuller answer lists the parts it read.
- Key figures come from the numbers companies file in a machine-readable form.
- Claude Sonnet writes the answers. Follow-ups can also search the web. Pictures in reports are left out, and nothing here is investment advice.`;
