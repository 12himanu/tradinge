import Link from "next/link";

/** A share in the paper desk: opens its paper-trading report, not the general stock page. */
export function PaperStockLink({ symbol, name }: { symbol: string; name?: string | null }) {
  return (
    <Link
      href={`/paper-trading/stocks/${encodeURIComponent(symbol)}`}
      className="font-medium hover:underline"
      title={name ? `${name}: paper trading report` : "Paper trading report"}
    >
      {symbol}
    </Link>
  );
}
