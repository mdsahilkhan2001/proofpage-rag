import type { DocumentVersionView } from "@proofpage/shared";
import { config } from "../config.ts";
import type { ExtractProblem } from "../pdf/extract.ts";

export type FailureCode = ExtractProblem | "too_heavy" | "ai_setup" | "ai_daily_limit" | "temporary";

// Every message says what happened and what to do next.
const messages: Record<FailureCode, { message: string; canRetry: boolean }> = {
  encrypted: {
    message: "This PDF is protected with a password. Save a copy without the password and upload that.",
    canRetry: false,
  },
  corrupt: {
    message: "This file is damaged and can't be opened. Try exporting the PDF again.",
    canRetry: false,
  },
  too_many_pages: {
    message: `This PDF has more than ${config.MAX_PDF_PAGES} pages. Split it and upload the parts.`,
    canRetry: false,
  },
  scanned: {
    message:
      "This PDF is made of pictures of pages, so there is no text to search. Run it through a text recognition (OCR) tool and upload the result.",
    canRetry: false,
  },
  no_text: {
    message: "We couldn't find any readable text in this PDF.",
    canRetry: false,
  },
  too_heavy: {
    message: "This PDF took too long to read. Try saving a smaller or simpler copy.",
    canRetry: true,
  },
  ai_setup: {
    message:
      "The text was read, but it can't be searched yet because the AI service isn't set up on this server.",
    canRetry: true,
  },
  ai_daily_limit: {
    message:
      "The text was read, but today's limit of the AI service is used up. Try again tomorrow: it continues where it stopped.",
    canRetry: true,
  },
  temporary: {
    message: "Something went wrong while reading this document. Please try again.",
    canRetry: true,
  },
};

export function describeFailure(code: string | null): DocumentVersionView["error"] {
  if (!code) return null;
  const known = messages[code as FailureCode] ?? messages.temporary;
  return { code, ...known };
}
