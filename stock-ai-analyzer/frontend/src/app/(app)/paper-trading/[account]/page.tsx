import type { Metadata } from "next";
import Link from "next/link";

import { PaperAccountView } from "@/features/paper/account-view";

export const metadata: Metadata = { title: "Paper account" };

export default async function PaperAccountPage({
  params,
}: {
  params: Promise<{ account: string }>;
}) {
  const { account } = await params;
  return (
    <div className="grid grid-cols-1 gap-6">
      <div>
        <Link href="/paper-trading" className="text-sm text-muted-foreground hover:underline">
          ← Paper trading desk
        </Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Paper account report</h1>
      </div>
      <PaperAccountView accountKey={account} />
    </div>
  );
}
