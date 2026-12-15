"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

import {
  ColumnsChart,
  DivergingBars,
  Histogram,
  LineChart,
  NEGATIVE,
  PALETTE,
  type ChartSeries,
} from "@/features/reports/charts";
import { npr, tone } from "@/features/reports/queries";
import { DataTable, Pct, ReportState, Section, Stat } from "@/features/reports/report-ui";
import { EquityChart } from "@/features/strategies/charts";

import { accountColor } from "./colors";
import { PaperStockLink } from "./stock-link";
import { DeskControls, ReadinessBadge } from "./controls";
import { ratio, usePaperAccount, usePaperSettings } from "./queries";
import type { Holding, LedgerRow, PaperAccount } from "./types";

const SIDE_TONE: Record<LedgerRow["side"], string> = {
  buy: "border-sky-600/40 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  sell: "border-violet-600/40 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  skip: "border-muted-foreground/30 bg-muted text-muted-foreground",
};

const REASON_LABEL: Record<string, string> = {
  decay: "Rank fell",
  trail: "Trailing stop",
  stop: "Hard stop",
  left_top: "Left the top list",
  left_list: "Left the list",
  score_fell: "Score fell",
};

/** `/paper-trading/[account]` (and the alpha report's Paper tab): one account in full. */
export function PaperAccountView({
  accountKey,
  embedded = false,
}: {
  accountKey: string;
  embedded?: boolean;
}) {
  const [settings, setSettings] = usePaperSettings();
  const query = usePaperAccount(accountKey, settings);
  if (!query.data) {
    return (
      <ReportState
        pending={query.isPending}
        error={query.error}
        empty
        emptyTitle="This account has not started yet"
        emptyText="It starts on its model's first signal: the strategies report after the evening sync, or the alpha review on Friday evening."
      />
    );
  }
  return (
    <PaperAccountBody
      account={query.data}
      embedded={embedded}
      controls={
        <DeskControls
          key={query.data.capital}
          capital={query.data.capital}
          settings={settings}
          onChange={setSettings}
        />
      }
    />
  );
}

export function PaperAccountBody({
  account,
  controls,
  embedded = false,
}: {
  account: PaperAccount;
  controls?: ReactNode;
  embedded?: boolean;
}) {
  const s = account.summary;
  const a = account.analytics;
  const color = accountColor(account.key);
  const pnl = s.equity - account.capital;
  const hasIndex = account.curve.some((c) => c.index !== null);

  const curveSeries: ChartSeries<"equity" | "market" | "index">[] = [
    { key: "equity", label: account.meta.title, ...color },
    { key: "market", label: "Same money in every share", ...PALETTE.market, dash: "4 3" },
    ...(hasIndex
      ? [{ key: "index" as const, label: "NEPSE index", ...PALETTE.market, dash: "1 3" }]
      : []),
  ];
  const dailySeries: ChartSeries<"account" | "market">[] = [
    { key: "account", label: account.meta.short, ...color },
    { key: "market", label: "Whole market", ...PALETTE.market },
  ];

  return (
    <div className="grid grid-cols-1 gap-8">
      <div className="grid grid-cols-1 gap-4 rounded-lg border bg-muted/30 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid min-w-0 grid-cols-1 gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("h-3 w-3 rounded-full", color.swatch)} aria-hidden />
              <h2 className="text-lg font-semibold tracking-tight">{account.meta.title}</h2>
              <Badge variant="outline">{account.meta.group}</Badge>
              <ReadinessBadge readiness={a.readiness} />
            </div>
            <p className="text-sm text-muted-foreground">
              Started with <strong className="text-foreground">{npr(account.capital)}</strong> on{" "}
              {formatDate(account.started_on, "UTC")} · {account.meta.rebalance} · marked to the
              close of {formatDate(account.as_of, "UTC")} · {a.readiness.note}
            </p>
          </div>
          <div className="flex flex-wrap gap-3 text-sm">
            <Link href={account.meta.href} className="underline">
              See the model&apos;s picks
            </Link>
            {!embedded ? (
              <Link href="/paper-trading" className="underline">
                All accounts
              </Link>
            ) : (
              <Link href={`/paper-trading/${account.key}`} className="underline">
                Full account report
              </Link>
            )}
          </div>
        </div>
        <ul className="grid list-disc grid-cols-1 gap-0.5 pl-5 text-sm">
          {account.meta.rules.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          {account.fee_note} {account.gains_tax_pct}% capital gains tax on each winning sale.{" "}
          {account.fill === "next_open"
            ? "Orders fill at the open of the session after the decision."
            : "Orders fill at the close the decision was made on (optimistic)."}
        </p>
        {controls}
      </div>

      {account.pending.length > 0 ? (
        <Section
          title="Orders waiting for the next open"
          blurb="Decided after the latest close, filled when the next session is synced."
        >
          <DataTable
            rows={account.pending}
            rowKey={(p) => `${p.side}-${p.symbol}`}
            columns={[
              { header: "Decided", cell: (p) => formatDate(p.signal_date, "UTC") },
              {
                header: "Side",
                cell: (p) => (
                  <Badge variant="outline" className={cn("uppercase", SIDE_TONE[p.side])}>
                    {p.side}
                  </Badge>
                ),
              },
              { header: "Stock", cell: (p) => <PaperStockLink symbol={p.symbol} /> },
              {
                header: "Qty",
                align: "right",
                cell: (p) => p.qty?.toLocaleString("en-IN") ?? "sized at fill",
              },
              {
                header: "Why",
                className: "text-xs text-muted-foreground",
                cell: (p) => <span className="line-clamp-2">{p.note ?? "—"}</span>,
              },
            ]}
          />
        </Section>
      ) : null}

      <StatGroup title="Result">
        <Stat
          label="Account value"
          value={npr(s.equity)}
          hint={
            <>
              <Money value={pnl} /> · <Pct value={s.return_pct} />
            </>
          }
        />
        <Stat
          label="Versus the market"
          value={<Pct value={a.return.excess_pct} />}
          hint={
            <>
              market <Pct value={s.market_return_pct} />
              {s.index_return_pct !== null ? (
                <>
                  {" "}
                  · NEPSE <Pct value={s.index_return_pct} />
                </>
              ) : null}
            </>
          }
        />
        <Stat
          label="Cash / invested"
          value={npr(s.cash)}
          hint={`${npr(s.holdings_value)} in ${account.holdings.length} shares · ${a.activity.exposure_pct.toFixed(0)}% invested on average`}
        />
        <Stat
          label="Costs paid"
          value={npr(s.fees_paid + s.tax_paid)}
          hint={`${a.activity.fee_drag_pct.toFixed(2)} pts fees · ${a.activity.tax_drag_pct.toFixed(2)} pts tax`}
        />
      </StatGroup>

      <StatGroup title="Risk">
        <Stat
          label="Volatility (annualised)"
          value={a.risk.volatility_pct === null ? "—" : `${a.risk.volatility_pct.toFixed(1)}%`}
          hint={
            a.risk.market_volatility_pct === null
              ? "needs two sessions"
              : `market ${a.risk.market_volatility_pct.toFixed(1)}%`
          }
        />
        <Stat
          label="Sharpe / Sortino"
          value={`${ratio(a.risk.sharpe)} / ${ratio(a.risk.sortino)}`}
          hint="return per unit of swing; Sortino counts only falls"
        />
        <Stat
          label="Max drawdown"
          value={<Pct value={a.risk.max_drawdown_pct} />}
          hint={`now ${a.risk.current_drawdown_pct.toFixed(2)}% · longest ${a.risk.max_drawdown_sessions} sessions under water`}
        />
        <Stat
          label="Beta / correlation"
          value={`${a.vs_market.beta === null ? "—" : a.vs_market.beta.toFixed(2)} / ${a.vs_market.correlation === null ? "—" : a.vs_market.correlation.toFixed(2)}`}
          hint="beta 1 moves with the market; under 1 is calmer"
        />
      </StatGroup>

      <StatGroup title="Edge">
        <Stat
          label="Alpha (annualised)"
          value={<Pct value={a.vs_market.alpha_annual_pct} />}
          hint="return not explained by market moves"
        />
        <Stat
          label="Information ratio"
          value={ratio(a.vs_market.information_ratio)}
          hint={`tracking error ${a.vs_market.tracking_error_pct === null ? "—" : `${a.vs_market.tracking_error_pct.toFixed(1)}%`}`}
        />
        <Stat
          label="Edge t-stat"
          value={ratio(a.vs_market.t_stat)}
          hint="about 2 or more before a lead is more than noise"
          className={
            a.vs_market.t_stat !== null && Math.abs(a.vs_market.t_stat) >= 2
              ? tone(a.vs_market.t_stat)
              : undefined
          }
        />
        <Stat
          label="Days beating the market"
          value={
            a.return.beat_market_days_pct === null
              ? "—"
              : `${a.return.beat_market_days_pct.toFixed(0)}%`
          }
          hint={`best day ${fmtPct(a.return.best_day_pct)} · worst ${fmtPct(a.return.worst_day_pct)}`}
        />
      </StatGroup>

      <StatGroup title="Trading">
        <Stat
          label="Hit rate"
          value={a.trades.hit_rate_pct === null ? "—" : `${a.trades.hit_rate_pct.toFixed(0)}%`}
          hint={
            a.trades.closed
              ? `${s.winning_trades} of ${a.trades.closed} closed trades won`
              : "no trade closed yet"
          }
        />
        <Stat
          label="Average win / loss"
          value={
            <span className="text-base">
              <Pct value={a.trades.average_win_pct} /> / <Pct value={a.trades.average_loss_pct} />
            </span>
          }
          hint={`profit factor ${a.trades.profit_factor === null ? "—" : a.trades.profit_factor.toFixed(2)}`}
        />
        <Stat
          label="Expectancy per trade"
          value={a.trades.expectancy === null ? "—" : <Money value={a.trades.expectancy} />}
          hint={
            a.trades.average_days_held === null
              ? "—"
              : `held ${a.trades.average_days_held} days on average`
          }
        />
        <Stat
          label="Turnover"
          value={`${a.activity.turnover_pct.toFixed(0)}%`}
          hint={`${s.trades} orders${s.skipped ? ` · ${s.skipped} skipped` : ""}`}
        />
      </StatGroup>

      <Section
        title="Account value"
        blurb="Daily close-to-close value against the same capital spread across every ordinary share, and the NEPSE index. The first step down is the buying commission."
      >
        <LineChart
          label="Paper account value against the market"
          rows={account.curve}
          series={curveSeries}
          baseline={account.capital}
          format={(v) => (v >= 1e6 ? `${(v / 1e6).toFixed(3)}M` : `${Math.round(v / 1000)}k`)}
        />
      </Section>

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-2">
        <Section
          title="Under water"
          blurb="How far below its own last peak the account was each day."
        >
          <LineChart
            label="Drawdown from the running peak"
            rows={a.drawdown.map((d) => ({ date: d.date, drawdown: d.drawdown_pct }))}
            series={[{ key: "drawdown", label: "Drawdown", ...NEGATIVE }]}
            baseline={0}
            format={(v) => `${v.toFixed(1)}%`}
            height={200}
          />
        </Section>
        <Section title="Daily returns" blurb="How many sessions fell in each half-point band.">
          <Histogram buckets={a.histogram} label="Distribution of daily returns" />
        </Section>
      </div>

      <Section
        title="Day by day against the market"
        blurb="The account's move each session beside the whole market's."
      >
        <ColumnsChart
          label="Daily return of the account and the market"
          dateKey="date"
          series={dailySeries}
          rows={a.daily.map((d) => ({ date: d.date, account: d.return_pct, market: d.market_pct }))}
        />
      </Section>

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-2">
        <Section
          title="What made and lost the money"
          blurb="Each share's profit or loss so far, realised and open, in points of the starting capital."
        >
          {a.contribution.length ? (
            <DivergingBars
              label="Contribution by share"
              items={(a.contribution.length > 17
                ? [...a.contribution.slice(0, 12), ...a.contribution.slice(-5)]
                : a.contribution
              ).map((c) => ({
                key: c.symbol,
                label: c.open ? c.symbol : `${c.symbol} (sold)`,
                value: c.pts,
                note: npr(c.pnl),
                href: `/paper-trading/stocks/${c.symbol}`,
              }))}
              format={(v) => `${v > 0 ? "+" : ""}${v.toFixed(2)} pts`}
              minSpan={0.05}
            />
          ) : (
            <p className="text-sm text-muted-foreground">No positions yet.</p>
          )}
        </Section>
        <Section
          title="Sectors"
          blurb="Today's weight in each sector, and what it has added so far."
        >
          <DataTable
            rows={a.sectors}
            rowKey={(r) => r.sector}
            empty="No sector exposure yet."
            columns={[
              { header: "Sector", cell: (r) => r.sector },
              {
                header: "Weight",
                align: "right",
                cell: (r) => <WeightBar pct={r.weight_pct} swatch={color.swatch} />,
              },
              { header: "Held", align: "right", cell: (r) => r.holdings },
              { header: "P&L", align: "right", cell: (r) => <Money value={r.pnl} /> },
            ]}
          />
        </Section>
      </div>

      {a.monthly.length > 1 ? (
        <Section title="Month by month" blurb="Each calendar month's return against the market's.">
          <DataTable
            rows={a.monthly}
            rowKey={(m) => m.month}
            columns={[
              { header: "Month", cell: (m) => m.month },
              { header: "Account", align: "right", cell: (m) => <Pct value={m.return_pct} /> },
              { header: "Market", align: "right", cell: (m) => <Pct value={m.market_pct} /> },
              {
                header: "Gap",
                align: "right",
                cell: (m) => <Pct value={m.return_pct - m.market_pct} />,
              },
            ]}
          />
        </Section>
      ) : null}

      <Section
        title="Holdings"
        blurb="Whole shares, each bought with an equal slot of the account, and why the model bought it."
      >
        <DataTable
          rows={account.holdings}
          rowKey={(h) => h.key}
          empty="No open positions."
          columns={[
            { header: "Stock", cell: (h) => <HoldingLink h={h} /> },
            {
              header: "Since",
              cell: (h) => (
                <span className="whitespace-nowrap">{formatDate(h.opened_on, "UTC")}</span>
              ),
            },
            { header: "Days", align: "right", cell: (h) => h.days_held },
            { header: "Qty", align: "right", cell: (h) => h.qty.toLocaleString("en-IN") },
            { header: "Avg cost", align: "right", cell: (h) => h.average_cost.toFixed(2) },
            { header: "Last", align: "right", cell: (h) => h.price.toFixed(2) },
            { header: "Value", align: "right", cell: (h) => npr(h.value) },
            { header: "P&L", align: "right", cell: (h) => <Money value={h.pnl} /> },
            { header: "P&L %", align: "right", cell: (h) => <Pct value={h.pnl_pct} /> },
            { header: "Weight", align: "right", cell: (h) => `${h.weight_pct.toFixed(1)}%` },
            {
              header: "Why it was bought",
              className: "min-w-64 max-w-sm text-xs text-muted-foreground",
              cell: (h) => (
                <span className="line-clamp-2" title={h.reason ?? undefined}>
                  {h.reason ?? "—"}
                </span>
              ),
            },
          ]}
        />
      </Section>

      {account.closed.length > 0 ? (
        <Section title="Closed trades" blurb="Proceeds are after selling costs and gains tax.">
          <DataTable
            rows={account.closed}
            rowKey={(t) => `${t.key}-${t.opened_on}`}
            columns={[
              { header: "Stock", cell: (t) => <PaperStockLink symbol={t.symbol} /> },
              {
                header: "Held",
                cell: (t) => (
                  <span className="whitespace-nowrap">
                    {formatDate(t.opened_on, "UTC")} → {formatDate(t.closed_on, "UTC")}
                  </span>
                ),
              },
              { header: "Days", align: "right", cell: (t) => t.days_held },
              { header: "Qty", align: "right", cell: (t) => t.qty.toLocaleString("en-IN") },
              { header: "Bought", align: "right", cell: (t) => t.entry_price.toFixed(2) },
              { header: "Sold", align: "right", cell: (t) => t.exit_price.toFixed(2) },
              { header: "Costs", align: "right", cell: (t) => npr(t.fees + t.tax) },
              { header: "P&L", align: "right", cell: (t) => <Money value={t.pnl} /> },
              { header: "P&L %", align: "right", cell: (t) => <Pct value={t.pnl_pct} /> },
              {
                header: "Why sold",
                className: "text-xs text-muted-foreground",
                cell: (t) => (t.reason ? (REASON_LABEL[t.reason] ?? t.reason) : "—"),
              },
            ]}
          />
        </Section>
      ) : null}

      <Section
        title="Order ledger"
        blurb="Every order the account placed, newest first, with the cash left after it."
      >
        <DataTable
          rows={account.ledger}
          rowKey={(l) => `${l.date}-${l.side}-${l.symbol}`}
          empty="No orders filled yet."
          columns={[
            {
              header: "Filled",
              cell: (l) => <span className="whitespace-nowrap">{formatDate(l.date, "UTC")}</span>,
            },
            {
              header: "Side",
              cell: (l) => (
                <Badge variant="outline" className={cn("uppercase", SIDE_TONE[l.side])}>
                  {l.side}
                </Badge>
              ),
            },
            { header: "Stock", cell: (l) => <PaperStockLink symbol={l.symbol} /> },
            {
              header: "Qty",
              align: "right",
              cell: (l) => (l.qty ? l.qty.toLocaleString("en-IN") : "—"),
            },
            { header: "Price", align: "right", cell: (l) => (l.price ? l.price.toFixed(2) : "—") },
            { header: "Amount", align: "right", cell: (l) => npr(l.gross) },
            { header: "Fees", align: "right", cell: (l) => npr(l.fees, true) },
            { header: "Tax", align: "right", cell: (l) => (l.tax ? npr(l.tax, true) : "—") },
            { header: "Cash after", align: "right", cell: (l) => npr(l.cash_after) },
            {
              header: "Why",
              className: "min-w-64 max-w-sm text-xs text-muted-foreground",
              cell: (l) => (
                <span className="line-clamp-2" title={l.note ?? undefined}>
                  {l.note ?? "—"}
                </span>
              ),
            },
          ]}
        />
      </Section>

      {account.extras.backtest ? (
        <Section
          title={`Backtest ${account.extras.backtest.start.slice(0, 4)}–${account.extras.backtest.end.slice(0, 4)} (simulated)`}
          blurb="Not this account's record: the engine's walk-forward test of the same rules on every NEPSE share, with costs. It shows what the method did in the past. The paper account above is the live check that it still works."
        >
          <div className="rounded-lg border p-4">
            <EquityChart points={account.extras.backtest.equity} />
          </div>
          <DataTable
            rows={account.extras.backtest.variants}
            rowKey={(v) => v.key}
            columns={[
              { header: "Variant", cell: (v) => v.label },
              {
                header: "Total",
                align: "right",
                cell: (v) => <Pct value={v.total_return_pct} digits={0} />,
              },
              {
                header: "A year",
                align: "right",
                cell: (v) => <Pct value={v.cagr_pct} digits={1} />,
              },
              { header: "Sharpe", align: "right", cell: (v) => v.sharpe.toFixed(2) },
              {
                header: "Max drawdown",
                align: "right",
                cell: (v) => <Pct value={v.max_drawdown_pct} digits={1} />,
              },
              {
                header: "Periods beating the market",
                align: "right",
                cell: (v) => `${v.beat_benchmark_pct.toFixed(0)}%`,
              },
            ]}
          />
        </Section>
      ) : null}

      <p className="text-xs text-muted-foreground">
        Paper trading only: no orders are sent anywhere. A share that did not trade on a day keeps
        its last close. A buy is skipped if the share did not trade at the fill session. Sharpe and
        Sortino use a zero risk-free rate and 240 sessions a year.
      </p>
    </div>
  );
}

function StatGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 grid-cols-1 gap-2">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">{children}</div>
    </section>
  );
}

function HoldingLink({ h }: { h: Holding }) {
  return (
    <span className="grid">
      <PaperStockLink symbol={h.symbol} name={h.name} />
      {h.position_id ? (
        <Link
          href={`/reports/alpha/positions/${h.position_id}`}
          className="text-xs text-muted-foreground hover:underline"
        >
          alpha position
        </Link>
      ) : null}
    </span>
  );
}

function WeightBar({ pct, swatch }: { pct: number; swatch: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="relative h-1.5 w-16 overflow-hidden rounded-full bg-muted" aria-hidden>
        <span
          className={cn("absolute inset-y-0 left-0 rounded-full", swatch)}
          style={{ width: `${Math.min(100, pct)}%` }}
        />
      </span>
      {pct.toFixed(1)}%
    </span>
  );
}

function Money({ value }: { value: number }) {
  return (
    <span className={cn("whitespace-nowrap tabular-nums", tone(value))}>
      {value > 0 ? "+" : value < 0 ? "−" : ""}
      {npr(Math.abs(value))}
    </span>
  );
}

function fmtPct(v: number | null): string {
  return v === null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
}
