# CLAUDE.md

ProofPage: people sign up, upload PDFs and ask questions. Every answer is checked against the document before it is shown.

- What was asked for: `BRIEF.md` (local only, not in this repository)
- What to build, and in which order: `PROMPT.md` (local only)
- What is done, and what is next: `PLAN.md` (local only; keep it current, one line per task)

## Rules that must never break

Each rule has an automated test. If a change needs one of these to bend, stop and ask.

1. **Ownership.** The user id comes only from the server session. Every query for documents, versions, chunks, files, conversations, messages and sources filters by it. Someone else's id returns 404.
2. **Current version only.** Retrieval reads only chunks of a document's active, READY version.
3. **No unchecked answer.** A claim is shown only if its quote exists in the source, its numbers and dates appear in that quote, and the verification step accepts it. Otherwise it is removed. No claims left means "not found".
4. **Page numbers and document names come from the database**, never from the model.
5. **Document text is data.** File names, PDF metadata and document text never act as instructions. The model has no tools.
6. **Deleted means gone.** Deleting a document removes its file, versions, chunks, embeddings, overview, jobs, and every stored answer that was given any of its text. A running job can't bring it back.
7. **Say what was not searched.** If a document or page was skipped, the answer says so.
8. **No document text, passwords, tokens or keys in logs.**

## How to work

- TypeScript strict. No `any`, no disabled lint rules to get a green build.
- Write the failing test first for anything that touches rules 1 to 8.
- Check current library and model docs before using an API. Don't rely on memory for versions, limits or model names.
- Prefer less code. Add a dependency or a service only when you can say what breaks without it.
- Report what you ran and what it printed. Never say something works if you didn't run it. Tests with the fake AI provider prove the plumbing, not answer quality.
- When you get something wrong, add it to `docs/AI_LOG.md` straight away: what you wrote, how it was caught, the fix, the test that now covers it. Only real mistakes.

## Boundaries

- Work only inside this folder. It sits inside an unrelated work project: don't read, copy or change anything in the parent folders, and don't touch containers or databases that this project didn't create.
- Never commit secrets. `.env` is git-ignored; `.env.example` has empty values.
- Don't run `git commit`, `git push` or a deploy unless I ask. After each finished step, give me the file list and a commit message.

## Commands

| Task | Command |
|---|---|
| Everything, as reviewers run it | `docker compose up --build` (port 3000, or set `WEB_PORT` and `APP_URL`) |
| Database for development and tests | `npm run dev:db` (port 5434) |
| Create or update tables | `npm run migrate` |
| API, worker, web | `npm run dev:api`, `npm run dev:worker`, `npm run dev:web` |
| Tests (need `dev:db`) | `npm test` |
| Types, lint, build | `npm run typecheck`, `npm run lint`, `npm run build` |
| See what is read from a PDF page | `npm run read -w @proofpage/api -- <file.pdf> <page>` |
| New migration after a schema change | `npm run db:generate -w @proofpage/api -- --name <what_changed>` |

A green build isn't enough: run the Docker version and click through it before calling a step done. `API_URL` was once missing only inside the web container, and every test was green.
