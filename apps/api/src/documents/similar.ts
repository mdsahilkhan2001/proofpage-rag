// People often upload a newer version as a new file. Then two versions would answer side by
// side, and the old one could win. These checks only lead to a question: the user decides.
import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import { db, schema, type Tx } from "../db/index.ts";

const { chunks, documents } = schema;

/** "HR_Policy v2 (final) 2024-05-01" and "hr policy" are the same name with other details. */
export function nameCore(title: string): string {
  return title
    .toLowerCase()
    .replace(/[_\-–.,()[\]]+/g, " ")
    .replace(/\b(v|ver|version|rev|revision)\s*\d+\b/g, " ")
    .replace(/\b(final|draft|copy|new|newest|latest|updated|old|signed|revised)\b/g, " ")
    .replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/g, " ")
    .replace(/\b\d+\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function similarByName(tx: Tx, userId: string, title: string): Promise<string | null> {
  const core = nameCore(title);
  if (core.length < 3) return null;
  const others = await tx
    .select({ id: documents.id, title: documents.title })
    .from(documents)
    .where(and(eq(documents.userId, userId), isNotNull(documents.activeVersionId)));
  return others.find((o) => nameCore(o.title) === core)?.id ?? null;
}

/** Share of identical sentences and rows from which two files look like versions of one document. */
const SAME_TEXT = 0.4;

export async function similarByContent(userId: string, documentId: string, versionId: string): Promise<string | null> {
  const lines = (where: ReturnType<typeof and>) => sql`
    select distinct ${chunks.versionId} as version_id, md5(lower(regexp_replace(line, '\\s+', ' ', 'g'))) as line
    from ${chunks}, regexp_split_to_table(${chunks.text}, '\\n+|(?<=[.;:?!])\\s+') as line
    where ${where} and length(line) >= 25`;
  const { rows } = await db.execute<{ id: string }>(sql`
    with mine as (${lines(and(eq(chunks.userId, userId), eq(chunks.versionId, versionId)))}),
    others as (${lines(
      and(
        eq(chunks.userId, userId),
        sql`${chunks.versionId} in (select ${documents.activeVersionId} from ${documents}
          where ${and(eq(documents.userId, userId), ne(documents.id, documentId), isNotNull(documents.activeVersionId))})`,
      ),
    )}),
    sizes as (select version_id, count(*) as lines from others group by version_id)
    select d.id
    from others join mine using (line) join sizes on sizes.version_id = others.version_id
    join documents d on d.active_version_id = others.version_id
    group by d.id, sizes.lines
    -- Of the larger of the two, so a short extract doesn't count as a version of a long report.
    having count(*) >= 3 and count(*) >= ${SAME_TEXT}::float * greatest(sizes.lines, (select count(*) from mine))
    order by count(*) desc
    limit 1`);
  return rows[0]?.id ?? null;
}
