import type { Metadata } from "next";
import { Chat } from "@/components/chat";

export const metadata: Metadata = { title: "Ask" };

export default function AskPage() {
  return <Chat />;
}
