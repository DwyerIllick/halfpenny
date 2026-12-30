/** Given to Claude only when the reader asks about the app. Keep it true when the app changes. */
export const ABOUT = `This is Halfpenny Papers, which turns a question into a table of real studies.
- Finding studies: a small Claude run turns the question into three short searches. The app sends them to OpenAlex, Europe PMC and arXiv, which are free databases of research papers, removes duplicates and ranks what comes back. Claude can't add a study from memory, so every row is a paper a database returned or a PDF the reader added.
- First answer: written from the abstracts (each paper's short summary) in about 20 seconds.
- The table: Claude reads about ten papers more closely, in full where they are shared under an open license and otherwise only the abstract. The row says which. Crossref is asked about retractions, meaning papers that were withdrawn.
- Checking: each entry needs a passage copied from the paper. The app looks that passage up in the paper's text, and the numbers in the entry must be in it. Otherwise the entry says "Not found". The app can't check Claude's judgment of whether a study supports or opposes the claim.
- Fuller answer: written from the checked table and the abstracts, with a rating of how strong the evidence is.
- A follow-up can add studies when the table doesn't answer it. The reader can add columns and PDFs, hide papers and export the table.
- Claude Sonnet reads and writes, and Claude Haiku plans the searches. Search words go to the databases. The databases miss some studies, and ten papers are not a complete review.`;
