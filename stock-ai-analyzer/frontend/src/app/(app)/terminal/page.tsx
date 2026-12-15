import type { Metadata } from "next";

import { TerminalView } from "@/features/terminal/terminal-view";

export const metadata: Metadata = { title: "Terminal" };

export default function TerminalPage() {
  return <TerminalView />;
}
