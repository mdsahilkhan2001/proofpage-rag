import type { AnswerView, PageReport } from "@proofpage/shared";
import { versionStatuses } from "@proofpage/shared";
import { sql, type SQL } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigserial,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  vector,
} from "drizzle-orm/pg-core";

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });
const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: at("created_at").notNull().defaultNow(),
});

export const sessions = pgTable(
  "sessions",
  {
    /** SHA-256 of the cookie value. A leaked database can't be used to log in. */
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: at("expires_at").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const documents = pgTable(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    /**
     * The only version that may be searched. A foreign key on (active_version_id, id),
     * added in the migration, makes it impossible to point at another document's version.
     */
    activeVersionId: uuid("active_version_id"),
    /**
     * Set when this upload looks like a newer version of another document. It isn't
     * searchable until the user says whether it is.
     */
    similarTo: uuid("similar_to").references((): AnyPgColumn => documents.id, { onDelete: "set null" }),
    /** The user said it is a document of its own, so don't ask again. */
    keptSeparate: boolean("kept_separate").notNull().default(false),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("documents_user_idx").on(t.userId, t.createdAt)],
);

export const versionStatus = pgEnum("version_status", versionStatuses);

export const documentVersions = pgTable(
  "document_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    fileName: text("file_name").notNull(),
    fileSize: integer("file_size").notNull(),
    sha256: text("sha256").notNull(),
    storageKey: text("storage_key"),
    status: versionStatus("status").notNull().default("queued"),
    stage: text("stage"),
    progress: integer("progress").notNull().default(0),
    errorCode: text("error_code"),
    pageCount: integer("page_count"),
    pageReport: jsonb("page_report").$type<PageReport[]>().notNull().default([]),
    createdAt: at("created_at").notNull().defaultNow(),
    readyAt: at("ready_at"),
  },
  (t) => [
    unique("document_versions_number_key").on(t.documentId, t.number),
    unique("document_versions_id_document_key").on(t.id, t.documentId),
  ],
);

/** Where a piece of chunk text sits on its page, in fractions of the page size. */
export type TextSpan = {
  page: number;
  /** Character range in the chunk text. */
  start: number;
  end: number;
  /** left, top, right, bottom */
  box: [number, number, number, number];
};

export const chunks = pgTable(
  "chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // The owner is repeated here so a search can never forget the join that filters by it.
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    versionId: uuid("version_id")
      .notNull()
      .references(() => documentVersions.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    kind: text("kind", { enum: ["text", "table"] }).notNull(),
    section: text("section"),
    pageStart: integer("page_start").notNull(),
    pageEnd: integer("page_end").notNull(),
    text: text("text").notNull(),
    tokens: integer("tokens").notNull(),
    spans: jsonb("spans").$type<TextSpan[]>().notNull(),
    embedding: vector("embedding", { dimensions: 1536 }),
    // "english" finds word forms. "simple" keeps codes, names and other languages intact.
    search: tsvector("search").generatedAlwaysAs(
      (): SQL =>
        sql`to_tsvector('english', coalesce(section, '') || ' ' || text) || to_tsvector('simple', coalesce(section, '') || ' ' || text)`,
    ),
  },
  (t) => [
    unique("chunks_position_key").on(t.versionId, t.position),
    index("chunks_user_version_idx").on(t.userId, t.versionId),
    index("chunks_search_idx").using("gin", t.search),
  ],
);

export const jobs = pgTable(
  "jobs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    // One job per version. Deleting the document deletes the job with it.
    versionId: uuid("version_id")
      .notNull()
      .unique()
      .references(() => documentVersions.id, { onDelete: "cascade" }),
    attempts: integer("attempts").notNull().default(0),
    runAfter: at("run_after").notNull().defaultNow(),
    /** Set while a worker holds the job. If the worker dies, the lock runs out and another takes over. */
    lockedUntil: at("locked_until"),
    lockedBy: uuid("locked_by"),
  },
  (t) => [index("jobs_next_idx").on(t.runAfter)],
);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("conversations_user_idx").on(t.userId, t.updatedAt)],
);

/** One question and its answer. */
export const exchanges = pgTable(
  "exchanges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    /** Null once a document it was based on was replaced or deleted. */
    answer: jsonb("answer").$type<AnswerView>(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("exchanges_conversation_idx").on(t.conversationId, t.createdAt)],
);

/**
 * Every document version whose text the model was given for an answer, cited or not:
 * an answer can carry something from a source it doesn't mention.
 */
export const exchangeVersions = pgTable(
  "exchange_versions",
  {
    exchangeId: uuid("exchange_id")
      .notNull()
      .references(() => exchanges.id, { onDelete: "cascade" }),
    versionId: uuid("version_id")
      .notNull()
      .references(() => documentVersions.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.exchangeId, t.versionId] }), index("exchange_versions_version_idx").on(t.versionId)],
);

/** Files still to be removed from disk. Written in the same transaction that deletes the rows. */
export const fileDeletions = pgTable("file_deletions", {
  storageKey: text("storage_key").primaryKey(),
  attempts: integer("attempts").notNull().default(0),
  runAfter: at("run_after").notNull().defaultNow(),
});
