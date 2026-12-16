import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { ai } from "../ai/index.ts";
import { db, schema } from "../db/index.ts";
import type { TextSpan } from "../db/schema.ts";
import { HttpError, notFound } from "../http/errors.ts";

const { chunks, documents, documentVersions } = schema;

/** Below this size the model reads everything, and no search can miss a passage. */
const READ_ALL_TOKENS = 30_000;
const CANDIDATES = 40;
const MAX_CONTEXT_TOKENS = 14_000;

export type Source = {
  id: string;
  versionId: string;
  position: number;
  kind: "text" | "table";
  section: string | null;
  pageStart: number;
  text: string;
  tokens: number;
  spans: TextSpan[];
};

export type ReadyDocument = { documentId: string; versionId: string; title: string; versionNumber: number };
export type Scope = { ready: ReadyDocument[]; notSearched: string[] };

/**
 * Decides what may be read for this question: documents of this user, in their active
 * version, that finished processing. Everything left out is named.
 */
export async function resolveScope(userId: string, documentIds: string[]): Promise<Scope> {
  const rows = await db
    .select({
      documentId: documents.id,
      title: documents.title,
      activeVersionId: documents.activeVersionId,
      similarTo: documents.similarTo,
      versionId: documentVersions.id,
      number: documentVersions.number,
      status: documentVersions.status,
      pageReport: documentVersions.pageReport,
    })
    .from(documents)
    .innerJoin(documentVersions, eq(documentVersions.documentId, documents.id))
    .where(and(eq(documents.userId, userId), documentIds.length ? inArray(documents.id, documentIds) : undefined))
    .orderBy(documents.createdAt, documentVersions.number);

  const found = new Set(rows.map((r) => r.documentId));
  if (documentIds.some((id) => !found.has(id))) throw notFound();

  const ready: ReadyDocument[] = [];
  const notSearched: string[] = [];
  for (const documentId of found) {
    const versions = rows.filter((r) => r.documentId === documentId);
    const newest = versions.at(-1)!;
    const active = versions.find((v) => v.versionId === v.activeVersionId && v.status === "ready");
    const name = `"${newest.title}"`;
    if (newest.similarTo) {
      const other = await titleOf(newest.similarTo);
      notSearched.push(`${name} may be a newer version of "${other}" (please answer that on the Documents page)`);
      continue;
    }
    if (active && newest.number > active.number) {
      // The user told us this text is out of date. Better no answer than one from the old version.
      notSearched.push(
        newest.status === "failed"
          ? `${name} is paused because its new version couldn't be read (see the Documents page)`
          : `${name} is paused while its new version is being read`,
      );
      continue;
    }
    if (!active) {
      notSearched.push(`${name} ${newest.status === "failed" ? "couldn't be read" : "is still being read"}`);
      continue;
    }
    ready.push({ documentId, versionId: active.versionId, title: active.title, versionNumber: active.number });
    const unread = active.pageReport.filter((p) => p.quality === "scanned" || p.quality === "unreadable").length;
    if (unread) notSearched.push(`${unread} ${unread === 1 ? "page" : "pages"} of "${active.title}" can't be read`);
  }
  // Also when only the older document was chosen: its answers may be out of date.
  const waiting = await db
    .select({ id: documents.id, title: documents.title, similarTo: documents.similarTo })
    .from(documents)
    .where(and(eq(documents.userId, userId), inArray(documents.similarTo, [...found, EMPTY_ID])));
  for (const w of waiting) {
    if (found.has(w.id)) continue;
    notSearched.push(`"${w.title}" may be a newer version of "${rows.find((r) => r.documentId === w.similarTo)!.title}" (please answer that on the Documents page)`);
  }
  if (ready.length === 0) {
    throw new HttpError(
      409,
      "nothing_to_search",
      found.size === 0 ? "Upload a document first." : `There is nothing to search right now: ${notSearched.join("; ")}.`,
    );
  }
  return { ready, notSearched };
}

/** Keeps `in (...)` valid when there is nothing to look for. */
const EMPTY_ID = "00000000-0000-0000-0000-000000000000";

async function titleOf(documentId: string): Promise<string> {
  const [row] = await db.select({ title: documents.title }).from(documents).where(eq(documents.id, documentId));
  return row?.title ?? "another document";
}

const columns = {
  id: chunks.id,
  versionId: chunks.versionId,
  position: chunks.position,
  kind: chunks.kind,
  section: chunks.section,
  pageStart: chunks.pageStart,
  text: chunks.text,
  tokens: chunks.tokens,
  spans: chunks.spans,
};

export type Evidence = {
  sources: Source[];
  /** Best match first. Empty when everything was read and nothing had to be ranked. */
  best: Source[];
  /** How many parts the selected documents have. Equal to sources.length when all were read. */
  totalParts: number;
};

export async function collectEvidence(userId: string, scope: Scope, question: string): Promise<Evidence> {
  const versionIds = scope.ready.map((d) => d.versionId);
  // Both conditions, always: the owner and the active versions. Rules 1 and 2 in CLAUDE.md.
  const allowed = and(eq(chunks.userId, userId), inArray(chunks.versionId, versionIds));

  const [size] = await db
    .select({ parts: sql<number>`count(*)::int`, tokens: sql<number>`coalesce(sum(${chunks.tokens}), 0)::int` })
    .from(chunks)
    .where(allowed);
  const totalParts = size!.parts;
  if (size!.tokens <= READ_ALL_TOKENS) {
    const sources = await db.select(columns).from(chunks).where(allowed).orderBy(chunks.versionId, chunks.position);
    return { sources: inDocumentOrder(sources, versionIds), best: [], totalParts };
  }

  const [vector] = await ai.embed([question]);
  const distance = sql`${chunks.embedding} <=> ${JSON.stringify(vector)}::vector`;
  const [byMeaning, byWords] = await Promise.all([
    db.select(columns).from(chunks).where(allowed).orderBy(distance).limit(CANDIDATES),
    searchWords(allowed, question, totalParts),
  ]);

  // The very best of each search is always read. Otherwise an exact match on a rare term
  // could lose to passages that are only average, but average in both lists.
  const certain = fuse(byWords.slice(0, 5), byMeaning.slice(0, 5));
  const ranked = [...new Map([...certain, ...fuse(byMeaning, byWords)].map((s) => [s.id, s])).values()];
  const picked = pick(ranked, versionIds);
  const neighbours = await loadNeighbours(userId, picked.slice(0, 5));
  const sources = withinBudget([...picked, ...neighbours.filter((n) => !picked.some((p) => p.id === n.id))]);
  return { sources: inDocumentOrder(sources, versionIds), best: picked, totalParts };
}

/**
 * Word search where a rare term counts more than a common one, as in BM25. Postgres ranks by
 * how often words occur, so "revenue" on every page would outweigh "Class B share" on one.
 */
async function searchWords(allowed: SQL | undefined, question: string, totalParts: number): Promise<Source[]> {
  const { rows: words } = await db.execute<{ word: string; place: number; stem: boolean }>(sql`
    select lexeme as word, unnest(positions) as place, true as stem from unnest(to_tsvector('english', ${question}))
    union all
    -- As typed, for codes, names and other languages. Filler words are those "english" drops.
    select lexeme, unnest(positions), false from unnest(to_tsvector('simple', ${question}))
    where to_tsvector('english', lexeme) <> ''::tsvector
    order by 3 desc, 2`);
  const quoted = (word: string) => `'${word.replaceAll("'", "''").replaceAll("\\", "\\\\")}'`;
  const stems = words.filter((w) => w.stem);
  // "total revenues" as a pair says much more than the two words anywhere in a passage.
  const pairs = stems.flatMap((w, i) => {
    const next = stems[i + 1];
    return next && next.place - w.place === 1 ? [`${quoted(w.word)} <-> ${quoted(next.word)}`] : [];
  });
  const terms = [...new Set([...words.map((w) => quoted(w.word)), ...pairs])].slice(0, 60);
  if (terms.length === 0) return [];

  const hits = db.$with("hits").as(
    db
      .select({ id: chunks.id, term: sql<string>`term`.as("term") })
      .from(chunks)
      .innerJoin(sql`unnest(${sql.param(terms)}::text[]) as term`, sql`${chunks.search} @@ term::tsquery`)
      .where(allowed),
  );
  const weights = db.$with("weights").as(
    db
      .select({ term: sql<string>`${hits.term}`.as("w_term"), weight: sql<number>`ln(1 + ${totalParts}::float / count(*))`.as("weight") })
      .from(hits)
      .groupBy(hits.term),
  );
  return db
    .with(hits, weights)
    .select(columns)
    .from(chunks)
    .innerJoin(hits, eq(hits.id, chunks.id))
    .innerJoin(weights, sql`${weights.term} = ${hits.term}`)
    .groupBy(chunks.id)
    .orderBy(sql`sum(${weights.weight}) desc`, chunks.position)
    .limit(CANDIDATES);
}

/** Reciprocal rank fusion: only the position in each list counts, so the two scores needn't be comparable. */
export function fuse<T extends { id: string }>(...lists: T[][]): T[] {
  const score = new Map<string, { item: T; score: number }>();
  for (const list of lists) {
    list.forEach((item, rank) => {
      const entry = score.get(item.id) ?? { item, score: 0 };
      entry.score += 1 / (60 + rank);
      score.set(item.id, entry);
    });
  }
  return [...score.values()].sort((a, b) => b.score - a.score).map((e) => e.item);
}

/** The best passages overall, and the best two of every document when a few were chosen to compare. */
function pick(ranked: Source[], versionIds: string[]): Source[] {
  const best = ranked.slice(0, 18);
  if (versionIds.length === 1 || versionIds.length > 8) return best;
  const share = versionIds.flatMap((id) => ranked.filter((s) => s.versionId === id).slice(0, 2));
  return [...new Set([...share, ...best])];
}

/** The passage before and after a good one often holds the heading, the unit or the exception. */
async function loadNeighbours(userId: string, around: Source[]): Promise<Source[]> {
  if (around.length === 0) return [];
  const places = around.flatMap((s) => [s.position - 1, s.position + 1].map((p) => sql`(${s.versionId}::uuid, ${p}::int)`));
  return db
    .select(columns)
    .from(chunks)
    .where(and(eq(chunks.userId, userId), sql`(${chunks.versionId}, ${chunks.position}) in (${sql.join(places, sql`, `)})`));
}

function withinBudget(sources: Source[]): Source[] {
  let used = 0;
  return sources.filter((s) => (used += s.tokens) <= MAX_CONTEXT_TOKENS);
}

const inDocumentOrder = (sources: Source[], versionIds: string[]) =>
  sources.toSorted(
    (a, b) => versionIds.indexOf(a.versionId) - versionIds.indexOf(b.versionId) || a.position - b.position,
  );
