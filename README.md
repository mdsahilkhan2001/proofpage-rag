# ProofPage

Upload your PDFs, ask in plain words, and see the exact line each answer came from. If the documents don't say it, ProofPage says so.

**[Watch the demo video](https://www.loom.com/share/dafd155d407841e9b17e2a6067c3c15e)** (3 minutes)

**[Read the project report](docs/ProofPage-Report.pdf)** (PDF, 10 pages): diagrams, every main tool explained, and how it was built

![An answer with its source line marked in the PDF](docs/screenshot.png)

*Ask a question and click the source. The PDF opens on that page with the line marked.*

## Screenshots

**The original page next to what ProofPage read from it.** Every value keeps its row and its column heading, so you can check the reading yourself.

![A financial table next to the text ProofPage read from it](docs/reading.png)

**Home page**

![The ProofPage home page](docs/home.png)

## Built with

| Part | Tools |
|---|---|
| Web app | Next.js, React, Tailwind CSS |
| API and worker | Node.js, Express, Zod |
| Data and search | PostgreSQL, pgvector, Drizzle ORM |
| Reading PDFs | pdf.js, with my own column and table detection |
| AI | OpenAI or Gemini: embeddings, then two calls per answer (write, then check) |
| Running and testing | Docker Compose, Vitest |

TypeScript everywhere. No LangChain or chat template.

## Run it

You need Docker and an AI key (OpenAI or Gemini).

```bash
git clone https://github.com/mdsahilkhan2001/proofpage-rag.git
cd proofpage-rag
cp .env.example .env        # Windows: copy .env.example .env
# put your key in .env, after AI_API_KEY=
docker compose up --build
```

Open http://localhost:3000. If that port is taken, set `WEB_PORT` and `APP_URL` in `.env`.

Without a key the app still starts. You can upload and read documents, and it tells you that questions need a key. `.env.example` shows the settings for both providers.

<details>
<summary>Development and tests</summary>

Needs Node 22.13 or newer, and Docker for the database.

```bash
npm install
npm run dev:db         # Postgres on port 5434
npm run migrate
npm run dev:api        # each in its own terminal
npm run dev:worker
npm run dev:web

npm test               # real Postgres, scripted AI replies
npm run typecheck
npm run lint
```

See what is read from a page: `npm run read -w @proofpage/api -- file.pdf 12`
</details>

## What users asked for, and what I built

| They said | ProofPage |
|---|---|
| A wrong answer is worse than no answer | Every statement needs a quote that really is in the document. Code checks the quote and the numbers, then a second AI call checks the meaning. What fails is not shown. |
| I need to see where it came from | Click a source: the PDF opens on that page with the line marked. |
| My documents are private | Every query filters by owner. Someone else's document looks the same as one that doesn't exist. |
| I can't have answers from the old version | Replacing a document pauses it, switches in one step, and takes back every answer that used the old one. If you upload a newer version as a new file, the app notices and asks. |
| Long PDFs full of tables | Tables keep their rows, column headings and units. Pages I can't read reliably are named, not hidden. |
| I don't always know what's in them | Text in a document is never treated as an instruction. Next to each page you can see what ProofPage read from it. |
| When I delete something, it's gone | File, text, search data and every answer that was given any of its text go together. Deleting the account removes everything. |

## How an answer is made

```mermaid
flowchart TD
  Q[Question] --> S[Choose what may be read:<br/>own documents, current version, ready]
  S --> R[Search by meaning and by words]
  R --> W[AI writes claims, each with an exact quote]
  W --> C{Code: is the quote there?<br/>Are the numbers in it?}
  C -- no --> X[Claim removed]
  C -- yes --> V{Second AI call:<br/>does the quote prove it?}
  V -- no --> X
  V -- yes --> L{Document still<br/>unchanged?}
  L -- yes --> A[Answer with sources]
  X --> N[Nothing left: not found]
```

- **Reading.** A PDF has no tables, only text at positions. ProofPage rebuilds columns, lines and tables from those positions. Each value is stored with its heading (`Revenue | 2023: 364,482`), so a quote carries its meaning with it.
- **Searching.** Small selections are read completely, so no search can miss anything. Larger ones combine vector search with word search, in which rare words count more.
- **Arithmetic.** The AI only says what to calculate. Code does the sum and shows the working.
- **Page numbers and names** come from the database, never from the AI.

**The parts:** a Next.js web app, an Express API, a worker that reads documents, and PostgreSQL with pgvector. The browser only talks to the web app; the API and database are not reachable from outside.

## Decisions and trade-offs

**Code decides what is shown, not the prompt.** This is the one I'd defend hardest. A prompt can ask for honesty but can't guarantee it. The price: two AI calls per answer, some correct answers refused, and no word-by-word streaming, because unchecked text must not appear. You see the steps instead.

**The job queue is a Postgres table, not Redis.** A job and its document live in the same database, so deleting a document also deletes its job in one transaction. A slow worker can't bring back something that was deleted. The price: less throughput than a real queue, which this size doesn't need.

**Documents pause while a new version is read.** Answering from the old one would be more convenient. But the user has just told us it is out of date.

**Unclear tables are kept as printed.** When columns can't be told apart safely, the page is marked "check against the original" and no headings are guessed.

**Exact vector search, no index.** The search runs only over one user's own text, which is small enough. An approximate index could miss passages without anyone noticing.

**One AI provider at a time, chosen by settings.** The code speaks the OpenAI API, which Gemini also offers. A backup model takes over when the first is busy.

## What I left out, and why

- **Word and Excel files.** PDFs with tables were the hard problem, so I did one format properly.
- **Reading scanned pages (OCR).** They are detected and named, so nobody trusts a silent gap. This is the first thing I'd add.
- **A summary of each document.** It would help with "I don't know what's in them", and it has to pass the same checks as answers.
- **Email confirmation and password reset.** They need an email service. So a typo in your email can't be corrected later.
- **Sharing and teams.** Every sharing feature is a new way to leak, and no early user asked for it.

## Biggest risks

1. **A true quote can still be misread.** The checks prove that the words and numbers are there. The meaning is judged by an AI, which can be wrong.
2. **Tables can be read wrongly without a warning.** I flag what looks unclear, but not every mistake looks unclear.
3. **Search can miss the right passage.** Then "not found" is wrong. "List everything" questions say when only a part was read.
4. **Hidden instructions in documents** can't be fully prevented. The AI has no tools and sees only your own documents, so the worst case is a bad answer, not a leak to someone else.
5. **The AI provider sees your text.** It is sent there to search and to answer. Providers may keep logs for a limited time after you delete. With a **free Gemini key** Google may use the text and people may read it, so never use one with real documents.
6. **Database backups** can keep deleted data until they expire.
7. **Cost.** Anyone can sign up, so there are daily limits per user and for the whole app.

## How it was checked

79 automated tests run against a real database. They feed in invented sources, changed quotes and wrong numbers, and check that none is shown. They also delete and replace documents in the middle of reading and answering.

The tests use scripted AI replies, so they prove the checks, not the quality of real answers. For that I asked real questions about public documents, such as a 152-page annual report. One answer was wrong although every test was green. That story, and what I changed, is in [docs/AI_LOG.md](docs/AI_LOG.md).

Still to do: a fixed set of about 30 questions with answers written by hand, to measure answer quality and compare models.

## How I used AI

I built this with Claude Code.

- [CLAUDE.md](CLAUDE.md): the eight rules that must never break
- [docs/AI_LOG.md](docs/AI_LOG.md): four places where the AI was wrong, and how each was caught
