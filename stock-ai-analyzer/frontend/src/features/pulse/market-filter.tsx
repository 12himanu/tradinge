import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

import type { MarketFilter } from "./types";

const LABEL: Record<MarketFilter["status"], string> = {
  strong: "Market behind it: full size",
  weak: "Weak market: half size",
  unknown: "Market not checked",
};

const TONE: Record<MarketFilter["status"], string> = {
  strong: "border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  weak: "border-amber-600/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  unknown: "border-muted-foreground/30 bg-muted text-muted-foreground",
};

/**
 * The NEPSE index backdrop for quick-trend sizing (P7-13c), as one line: a badge, the index move,
 * and the measured reason. Shared by the pulse page and the stock page's ticket.
 */
export function MarketFilterNote({
  filter,
  className,
}: {
  filter: MarketFilter;
  className?: string;
}) {
  return (
    <div
      className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-xs", className)}
      aria-label="NEPSE market filter"
    >
      <Badge variant="outline" className={TONE[filter.status]}>
        {LABEL[filter.status]}
      </Badge>
      {filter.index_as_of ? (
        <span className="tabular-nums text-muted-foreground">
          NEPSE {filter.index_close?.toLocaleString("en-US", { maximumFractionDigits: 2 }) ?? "—"}{" "}
          on {formatDate(filter.index_as_of, "UTC")}
        </span>
      ) : null}
      <span className="text-muted-foreground">{filter.reason}</span>
    </div>
  );
}
