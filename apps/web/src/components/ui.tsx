import type { ComponentProps, ReactNode } from "react";

type Look = "primary" | "outline" | "plain" | "danger";
const looks: Record<Look, string> = {
  primary: "bg-ink text-white hover:bg-ink/85",
  outline: "border border-line bg-paper hover:border-faint",
  plain: "hover:bg-ink/6",
  danger: "bg-bad text-white hover:bg-bad/85",
};

export const buttonClass = (look: Look) =>
  `inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3.5 text-sm font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${looks[look]}`;

export function Button({ look = "outline", className = "", ...props }: ComponentProps<"button"> & { look?: Look }) {
  return <button type="button" {...props} className={`${buttonClass(look)} ${className}`} />;
}

export function Notice({ tone, children }: { tone: "warn" | "bad"; children: ReactNode }) {
  const tones = { warn: "bg-warn-soft text-warn", bad: "bg-bad-soft text-bad" };
  return (
    <div role={tone === "bad" ? "alert" : undefined} className={`rounded-lg px-4 py-3 text-sm ${tones[tone]}`}>
      {children}
    </div>
  );
}
