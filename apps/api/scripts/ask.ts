// Asks the development database and shows what was thrown out, and why:
//   npm run ask -w @proofpage/api -- someone@example.com "document title" "question" ["another question"]
import { and, eq } from "drizzle-orm";
import { answerQuestion } from "../src/ask/answer.ts";
import { db, pool, schema } from "../src/db/index.ts";

const [email, title, ...questions] = process.argv.slice(2);
const [doc] = await db
  .select({ id: schema.documents.id, userId: schema.documents.userId })
  .from(schema.documents)
  .innerJoin(schema.users, eq(schema.users.id, schema.documents.userId))
  .where(and(eq(schema.users.email, email!), eq(schema.documents.title, title!)));
if (!doc) throw new Error("no such user or document");

for (const question of questions) {
  const started = performance.now();
  const { answer, rejected } = await answerQuestion({ userId: doc.userId, question, documentIds: [doc.id], history: [] });
  console.log(`\n### ${question}  (${((performance.now() - started) / 1000).toFixed(0)}s, ${answer.status})`);
  for (const c of answer.claims) {
    console.log(`  ${c.text}${c.working ? `   [${c.working}]` : ""}`);
    for (const s of c.citations) console.log(`      p.${s.page} "${s.quote.slice(0, 200)}"`);
  }
  if (answer.missing) console.log(`  missing: ${answer.missing}`);
  for (const r of rejected) console.log(`  REJECTED ${r}`);
}
await pool.end();
