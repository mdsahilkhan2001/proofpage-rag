import type { Metadata } from "next";
import { DocumentList } from "@/components/document-list";

export const metadata: Metadata = { title: "Documents" };

export default function DocumentsPage() {
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-5 py-8">
      <h1 className="text-2xl font-semibold tracking-tight">Documents</h1>
      <DocumentList />
    </main>
  );
}
