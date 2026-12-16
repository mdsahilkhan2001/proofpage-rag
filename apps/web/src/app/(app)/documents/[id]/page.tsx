import type { Metadata } from "next";
import { DocumentReader } from "@/components/document-reader";

export const metadata: Metadata = { title: "Document" };

export default async function DocumentPage({ params }: PageProps<"/documents/[id]">) {
  const { id } = await params;
  return <DocumentReader id={id} />;
}
