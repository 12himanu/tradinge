"use client";

import { useQuery } from "@tanstack/react-query";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ApiError } from "@/lib/api/client";
import type { DriftStatus, OddsDrift, OddsRecord } from "@/lib/api/types";

import { getOddsDrift } from "./api";
import { RValue, formatRate } from "./stat-primitives";

const STATUS: Record<DriftStatus, { text: string; tone: string }> = {
  too_few: { text: "Too few to judge", tone: "text-muted-foreground" },
  in_line: {
    text: "In line",
    tone: "border-emerald-600/40 text-emerald-700 dark:text-emerald-400",
  },
  worse: { text: "Worse than backtest", tone: "border-destructive/50 text-destructive" },
  better: {
    text: "Better than backtest",
    tone: "border-emerald-600/40 text-emerald-700 dark:text-emerald-400",
  },
};

function StatusBadge({ status }: { status: DriftStatus }) {
  return (
    <Badge variant="outline" className={STATUS[status].tone}>
      {STATUS[status].text}
    </Badge>
  );
}

function Rate({ record }: { record: OddsRecord }) {
  if (record.win_rate === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex flex-col leading-tight">
      <span className="font-medium tabular-nums">{formatRate(record.win_rate)}</span>
      <span className="text-xs tabular-nums text-muted-foreground">
        {formatRate(record.win_low)}–{formatRate(record.win_high)} · n={record.trades}
      </span>
    </span>
  );
}

/**
 * The scanner's resolved BUYs set against the backtest odds each plan was shown. A bucket whose live
 * range sits wholly below its backtest range means the quoted odds have become too generous.
 */
export function OddsDriftView() {
  const drift = useQuery<OddsDrift, ApiError>({
    queryKey: ["stats", "odds-drift"],
    queryFn: ({ signal }) => getOddsDrift(signal),
  });

  if (drift.isError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Can&apos;t load the comparison</AlertTitle>
        <AlertDescription>{drift.error.message}</AlertDescription>
      </Alert>
    );
  }
  if (drift.isPending) return <Skeleton className="h-48 w-full" />;

  const data = drift.data;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          Scanner BUYs: promised vs delivered
          <StatusBadge status={data.status} />
        </CardTitle>
        <CardDescription>
          Each BUY is shown how setups like it did in the backtest. Once it resolves, its result is
          counted here against that promise. A bucket needs 10 resolved picks before it is judged.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {data.resolved === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="odds-drift-empty">
            No scanner BUY with measured odds has resolved yet
            {data.open > 0 ? ` (${data.open} still open)` : ""}. Picks resolve within 20 sessions.
          </p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <dt className="text-xs text-muted-foreground">Backtest odds, averaged</dt>
                <dd className="text-lg font-semibold tabular-nums">
                  {formatRate(data.expected_win_rate)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Live win rate</dt>
                <dd className="text-lg font-semibold">
                  <Rate record={data.live} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Live average</dt>
                <dd className="text-lg font-semibold">
                  <RValue value={data.live.avg_r} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Still open</dt>
                <dd className="text-lg font-semibold tabular-nums">{data.open}</dd>
              </div>
            </dl>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Setup bucket</TableHead>
                  <TableHead>Backtest</TableHead>
                  <TableHead>Live</TableHead>
                  <TableHead>Avg R (backtest / live)</TableHead>
                  <TableHead>Verdict</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.buckets.map((bucket) => (
                  <TableRow key={bucket.key}>
                    <TableCell className="max-w-64 whitespace-normal">{bucket.label}</TableCell>
                    <TableCell>
                      <Rate record={bucket.backtest} />
                    </TableCell>
                    <TableCell>
                      <Rate record={bucket.live} />
                    </TableCell>
                    <TableCell>
                      <RValue value={bucket.backtest.avg_r} /> /{" "}
                      <RValue value={bucket.live.avg_r} />
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={bucket.status} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        )}
      </CardContent>
    </Card>
  );
}
