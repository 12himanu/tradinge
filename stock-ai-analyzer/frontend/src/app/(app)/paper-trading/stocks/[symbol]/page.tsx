import type { Metadata } from "next";
import Link from "next/link";

import { PaperStockView } from "@/features/paper/stock-view";

type Props = { params: Promise<{ symbol: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { symbol } = await params;
  return { title: `${decodeURIComponent(symbol).toUpperCase()} · Paper trading` };
}

export default async function PaperStockPage({ params }: Props) {
  const { symbol } = await params;
  return (
    <div className="grid grid-cols-1 gap-6">
      <div>
        <Link href="/paper-trading" className="text-sm text-muted-foreground hover:underline">
          ← Paper trading desk
        </Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Paper trading: stock report</h1>
      </div>
      <PaperStockView symbol={decodeURIComponent(symbol).toUpperCase()} />
    </div>
  );
}
