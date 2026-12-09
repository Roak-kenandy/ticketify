import type { Metadata } from "next";
import { AppShell } from "@/components/shell/app-shell";

export const metadata: Metadata = { title: "Help & Documentation" };

export default function HelpLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
