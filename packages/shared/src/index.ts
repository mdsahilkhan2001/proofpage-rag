import { z } from "zod";

// Shapes shared by the API and the web app. The API validates with these and the
// web app gets its types from them, so the two can't drift apart.

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email("Enter a valid email address."));

export const registerSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(8, "Use at least 8 characters.")
    .max(128, "Use at most 128 characters."),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Enter your password.").max(128),
});

export type User = { id: string; email: string };

export const versionStatuses = ["queued", "processing", "ready", "failed", "superseded"] as const;
export type VersionStatus = (typeof versionStatuses)[number];

/** How well a page could be read. Shown to the user, and used to say what was not searched. */
export const pageQualities = ["good", "doubtful", "scanned", "unreadable", "blank"] as const;
export type PageQuality = (typeof pageQualities)[number];

export type PageReport = {
  page: number;
  quality: PageQuality;
  /** Why the page isn't "good", in words a user understands. */
  note?: string;
};

export type DocumentVersionView = {
  id: string;
  number: number;
  fileName: string;
  fileSize: number;
  status: VersionStatus;
  /** 0 to 100 while processing. */
  progress: number;
  stage: string | null;
  error: { code: string; message: string; canRetry: boolean } | null;
  pageCount: number | null;
  /** Only pages that need a warning. */
  pageWarnings: PageReport[];
  createdAt: string;
};

export type DocumentView = {
  id: string;
  title: string;
  activeVersion: DocumentVersionView | null;
  latestVersion: DocumentVersionView;
  /** "Is this a newer version of ...?" Not searchable until the user has answered. */
  similarTo: { id: string; title: string } | null;
  createdAt: string;
};

export const renameSchema = z.object({
  title: z.string().trim().min(1, "Type a name.").max(200, "Please use a shorter name."),
});
export const similarSchema = z.object({ isNewerVersion: z.boolean() });
export const deleteAccountSchema = z.object({ password: z.string().min(1, "Enter your password.").max(128) });

/** What ProofPage read from one page, so people can compare it with the original. */
export type ExtractedChunkView = {
  id: string;
  kind: "text" | "table";
  section: string | null;
  pageStart: number;
  pageEnd: number;
  text: string;
};

export const questionSchema = z.object({
  question: z.string().trim().min(2, "Type a question.").max(1000, "Please keep the question under 1,000 characters."),
  conversationId: z.uuid().nullable(),
  /** Empty means all documents. */
  documentIds: z.array(z.uuid()).max(50),
});
export type QuestionInput = z.infer<typeof questionSchema>;

/** left, top, right, bottom, as fractions of the page */
export type Box = [number, number, number, number];

export type Citation = {
  documentId: string;
  versionId: string;
  title: string;
  versionNumber: number;
  page: number;
  /** Exactly as it stands in the document. */
  quote: string;
  boxes: Box[];
};

export type Claim = {
  text: string;
  citations: Citation[];
  /** Shown when the app worked a number out from cited numbers. */
  working: string | null;
};

export const answerStatuses = ["answered", "partial", "conflict", "not_found", "not_a_question"] as const;
export type AnswerStatus = (typeof answerStatuses)[number];

export type AnswerView = {
  status: AnswerStatus;
  claims: Claim[];
  /** What part of the question has no answer in the documents. */
  missing: string | null;
  /** The question as it was searched, when that differs from what was typed. */
  searchedFor: string | null;
  /** Closest passages when nothing was found. Not an answer. */
  related: Omit<Citation, "boxes">[];
  /** Documents and pages that were left out, in words. */
  notSearched: string[];
  /** Set when a "list everything" question couldn't see every part of the documents. */
  mayBeIncomplete: string | null;
};

export type ExchangeView = { id: string; question: string; answer: AnswerView | null; createdAt: string };
export type ConversationSummary = { id: string; title: string; updatedAt: string };
export type ConversationView = ConversationSummary & { exchanges: ExchangeView[] };

/** The answer arrives as one JSON object per line: steps first, then the result or an error. */
export const answerSteps = ["searching", "writing", "checking"] as const;
export type AnswerStep = (typeof answerSteps)[number];
export type AnswerEvent =
  | { step: AnswerStep }
  | { conversationId: string; exchange: ExchangeView }
  | ApiError;

export type AppConfigView = {
  aiReady: boolean;
  maxUploadMb: number;
  maxPdfPages: number;
  maxDocuments: number;
};

export type ApiError = { error: { code: string; message: string; fields?: Record<string, string> } };
