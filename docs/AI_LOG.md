# Where the AI was wrong

Claude Code wrote most of this code. These are real mistakes, logged when they were found.

## 1. A dash that means "nothing" became a minus sign (15 Dec, PDF tables)

- **What it wrote.** Some PDFs place a sign apart from its number, such as `$` and `1,250`. The code joined any lone `$`, `(` or `-` to the number in the next cell, however far away it was. See `joinStrays` in `apps/api/src/pdf/lines.ts`.
- **Why it was wrong.** In financial tables a dash in a cell means "nil". The row `Net loss on disposal | (12.5) | - | (3.1)` became `(12.5) | -(3.1)`. The gap between two years disappeared, and **every row** of the table then had 2023 and 2022 in one column. Any answer from that table could have used the wrong year.
- **How it was caught.** The test "keeps each value with its row and its column heading" has a nil cell on purpose. It failed on the first run.
- **The fix.** A dash or bracket joins a number only when it stands right next to it. A currency sign still may stand apart, because it never has a meaning of its own.
- **What covers it now.** The same test in `apps/api/test/extract.test.ts`.

## 2. Three columns of text were read as one table (15 Dec, PDF reading order)

- **What it wrote.** It grouped all text at the same height into lines across the whole page, and looked for columns afterwards.
- **Why it was wrong.** When the gap between columns is narrow, or the columns are a few points out of step, text from two columns is glued into one line and can't be separated again. The sentences came out mixed. The test PDFs had two columns with a wide gap, so every test passed.
- **How it was caught.** By running it on a PDF nobody here made: IRS Publication 17 (142 pages, three columns). The summary said 1,474 tables, which can't be right. Comparing page 30 with the original showed the mixed text.
- **The fix.** Columns are found first, from the empty vertical strips between the text, and lines are built inside each column. See `apps/api/src/pdf/columns.ts`.
- **What covers it now.** The test "reads three narrow columns one after the other", with columns that are out of step on purpose.
- **What I take from it.** Test files made by the author of the code share the author's blind spots.

## 3. Large uploads were cut at 10 MB (15 Dec, web app)

- **What it wrote.** The web app passes `/api` requests on to the API with a Next.js rewrite. The notes said that Next.js limits request bodies to 10 MB "when a proxy file is used". There is no such file here, so no setting was added.
- **Why it was wrong.** The limit applies to rewrites as well. A 24 MB PDF was cut after 10 MB. The upload bar stayed at 100% forever, with no error, although the app promises 25 MB.
- **How it was caught.** The plan said to prove a large upload through the real Docker setup instead of trusting the documentation. The browser test uploaded a 24 MB file and it never arrived. The web container's log named the limit.
- **The fix.** `proxyClientMaxBodySize` in `apps/web/next.config.ts`. The API still enforces the real limit, with a clear message.
- **What covers it now.** The 24 MB upload in the browser check. API tests can't catch this one, because they don't go through the web app.

## 4. A wrong answer that passed every check (16 Dec, answering)

- **What happened.** Question: "What were the total revenues in 2023?" Answer: $276,185 million, with a correct quote and page. That is the number for **2021**. The right one is $364,482 million.
- **How it was caught.** By asking real questions about a real report (Berkshire Hathaway 2023) and comparing the answers with the PDF. All 59 automated tests were green.
- **Why it passed.** Three mistakes lined up:
  1. One table has a block of rows for each year, with the year as a label above the block. The table was split into parts, and the first label, "2023", had been taken for a column heading and was repeated above the rows of 2021.
  2. The number check looked for "2023" in the quote **or the document title**. The file is called `berkshire-2023`, so any claim about 2023 was accepted.
  3. The word search gave filler words like "what" and "the" the same weight as others. The right line was ranked 176th and never reached the model.
- **The fix.** Every part of a split table names the block its rows belong to (`chunk.ts`). File names and column headings no longer count as proof of a number (`placeOf` in `check.ts`). Search weighs rare words and word pairs more, and drops filler words (`searchWords` in `retrieve.ts`).
- **What covers it now.** One test for each of the three, and this question is part of the evaluation.
- **What I take from it.** A correct quote is not a correct answer. The check has to ask what the quote is *about*.
