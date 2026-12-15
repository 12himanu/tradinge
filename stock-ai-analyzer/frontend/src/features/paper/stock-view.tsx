"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

import { tradeMath } from "@/features/market/costs";
import {
  CandleChart,
  LineChart,
  PALETTE,
  type ChartSeries,
  type RefLine,
} from "@/features/reports/charts";
import { npr, tone } from "@/features/reports/queries";
import { DataTable, Pct, ReportState, Section, Stat } from "@/features/reports/report-ui";

import { accountColor } from "./colors";
import { DeskControls } from "./controls";
import { ratio, usePaperSettings, usePaperStock } from "./queries";
import type { AccountKey, EvidenceLine, PaperStock, ProspectHorizon } from "./types";

const STATUS: Record<string, { label: string; tone: string }> = {
  holding: {
    label: "Holding",
    tone: "border-sky-600/40 bg-sky-500/10 text-sky-800 dark:text-sky-300",
  },
  pending: {
    label: "Order waiting",
    tone: "border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  },
  closed: {
    label: "Sold",
    tone: "border-violet-600/40 bg-violet-500/10 text-violet-800 dark:text-violet-300",
  },
  never: {
    label: "Never owned",
    tone: "border-muted-foreground/30 bg-muted text-muted-foreground",
  },
};

const STYLE_KEYS = ["buffett", "graham", "templeton", "simons", "momentum"] as const;

/** `/paper-trading/stocks/[symbol]`: one share through the paper desk's eyes. */
export function PaperStockView({ symbol }: { symbol: string }) {
  const [settings, setSettings] = usePaperSettings();
  const query = usePaperStock(symbol, settings);
  if (!query.data) {
    return (
      <ReportState
        pending={query.isPending}
        error={query.error}
        empty
        emptyTitle={`No share called ${symbol}`}
        emptyText="Check the symbol, or open a share from a paper account's holdings."
      />
    );
  }
  return (
    <PaperStockBody
      stock={query.data}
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

export function PaperStockBody({ stock, controls }: { stock: PaperStock; controls?: ReactNode }) {
  const p = stock.paper;
  const t = stock.technicals;
  const r = stock.risk;
  const liveAlpha = stock.alpha.find((a) => a.closed_on === null) ?? null;
  const plan = stock.scan?.plans.find((pl) => pl.direction === "long") ?? null;

  // Paper orders as chart events, grouped when they fall within a week of each other so the
  // labels never stack on a year-long chart.
  const fills = p.ledger
    .filter((l) => l.side !== "skip")
    .sort((a, b) => a.date.localeCompare(b.date));
  const clusters: { date: string; last: string; buys: number; sells: number }[] = [];
  for (const l of fills) {
    const c = clusters[clusters.length - 1];
    const gap = c ? (Date.parse(l.date) - Date.parse(c.last)) / 86_400_000 : Infinity;
    const target = c && gap <= 7 ? c : { date: l.date, last: l.date, buys: 0, sells: 0 };
    if (target !== c) clusters.push(target);
    target.last = l.date;
    if (l.side === "buy") target.buys += 1;
    else target.sells += 1;
  }
  const events = clusters.map((c) => ({
    date: c.date,
    label: [c.buys ? `Paper buys ×${c.buys}` : "", c.sells ? `sells ×${c.sells}` : ""]
      .filter(Boolean)
      .join(" · "),
  }));
  const marks: RefLine[] = [
    ...(p.position
      ? [
          {
            value: p.position.average_cost,
            label: `Paper cost ${p.position.average_cost.toFixed(0)}`,
            tone: "neutral" as const,
          },
        ]
      : []),
    ...(liveAlpha?.stop_price
      ? [
          {
            value: liveAlpha.stop_price,
            label: `Alpha stop ${liveAlpha.stop_price.toFixed(0)}`,
            tone: "bad" as const,
          },
        ]
      : []),
    ...(liveAlpha?.trail_price
      ? [
          {
            value: liveAlpha.trail_price,
            label: `Trail ${liveAlpha.trail_price.toFixed(0)}`,
            tone: "bad" as const,
          },
        ]
      : []),
    ...(t.high_52w
      ? [{ value: t.high_52w, label: `52w high ${t.high_52w.toFixed(0)}`, tone: "good" as const }]
      : []),
  ];

  const modelSeries: ChartSeries<string>[] = [
    { key: "quant", label: "Quant percentile", ...accountColor("quant") },
    ...STYLE_KEYS.map((k) => ({
      key: k,
      label: stock.models.styles.find((s) => s.key === k)?.investor ?? k,
      ...accountColor(`style-${k}`),
    })),
  ];
  const modelRows = stock.models.history.map((h) => {
    const row: Record<string, number | null | string> = { date: h.date };
    for (const s of modelSeries) row[s.key] = (h[s.key] as number | null) ?? null;
    return row as { date: string } & Record<string, number | null>;
  });

  return (
    <div className="grid grid-cols-1 gap-8">
      <div className="grid grid-cols-1 gap-3 rounded-lg border bg-muted/30 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="text-2xl font-semibold tracking-tight">{stock.symbol}</h2>
              <span className="text-xl tabular-nums">{stock.last_close?.toFixed(2) ?? "—"}</span>
              <Pct value={stock.change_pct} />
            </div>
            <p className="text-sm text-muted-foreground">
              {stock.name ?? ""}
              {stock.sector ? ` · ${stock.sector}` : ""} · close of{" "}
              {stock.as_of ? formatDate(stock.as_of, "UTC") : "—"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <BalanceBadge balance={stock.balance} />
            <Badge variant="outline">
              {p.holding_accounts} of {p.accounts.length} accounts hold it
            </Badge>
            <Link href={`/stocks/${stock.symbol}`} className="text-sm underline">
              Full stock page
            </Link>
          </div>
        </div>
        {controls}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <EvidenceList title="What's working" lines={stock.working} positive />
        <EvidenceList title="What's not working" lines={stock.not_working} positive={false} />
      </div>

      <section className="grid min-w-0 grid-cols-1 gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Paper position (all accounts)
        </h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Paper P&L on this share"
            value={<Money value={p.total_pnl} />}
            hint={`${npr(p.realised_pnl)} realised · ${npr(p.costs_paid)} costs paid`}
          />
          <Stat
            label="Held now"
            value={p.position ? `${p.position.qty.toLocaleString("en-IN")} shares` : "None"}
            hint={
              p.position
                ? `${npr(p.position.value)} at ${stock.last_close?.toFixed(2)}`
                : "no account holds it today"
            }
          />
          <Stat
            label="Average cost"
            value={p.position ? p.position.average_cost.toFixed(2) : "—"}
            hint={p.position ? <Pct value={p.position.pnl_pct} /> : "—"}
          />
          <Stat
            label="First paper buy"
            value={p.first_buy ? formatDate(p.first_buy, "UTC") : "Never"}
            hint={
              stock.relative.length > 1 ? (
                <>
                  vs market{" "}
                  <Pct
                    value={
                      stock.relative[stock.relative.length - 1].stock -
                      stock.relative[stock.relative.length - 1].market
                    }
                  />{" "}
                  pts since
                </>
              ) : (
                "—"
              )
            }
          />
        </div>
      </section>

      <Section
        title="Price with the paper trades"
        blurb="Daily candles for the last year. Dashed lines: the paper accounts' average cost, the alpha portfolio's live stop and the 52-week high. Labels mark the days paper orders filled."
      >
        <CandleChart
          bars={stock.bars}
          label={`${stock.symbol} daily candles`}
          marks={marks}
          events={events.slice(-6)}
          height={340}
        />
      </Section>

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-2">
        <Section
          title="Against the market since the first paper buy"
          blurb="The share and the whole market (equal weight), both rebased to 100 at the first paper buy."
        >
          <LineChart
            label="Share against the market since the first paper buy"
            rows={stock.relative}
            series={[
              { key: "stock", label: stock.symbol, ...PALETTE.blue },
              { key: "market", label: "Whole market", ...PALETTE.market, dash: "4 3" },
            ]}
            baseline={100}
            format={(v) => v.toFixed(1)}
            height={220}
          />
        </Section>
        <Section
          title="How the models rate it over time"
          blurb="Quant percentile (100 is the market's best) and each investor style's score on every stored report. A falling line is a model losing conviction."
        >
          <LineChart
            label="Model scores over time"
            rows={modelRows}
            series={modelSeries}
            format={(v) => v.toFixed(0)}
            marks={[{ value: 80, label: "Buy line 80", tone: "good" }]}
            height={220}
          />
        </Section>
      </div>

      <Section
        title="Each paper account and this share"
        blurb="Who holds it, at what cost, what it has made, and why each model bought or sold it."
      >
        <DataTable
          rows={p.accounts}
          rowKey={(a) => a.key}
          columns={[
            {
              header: "Account",
              cell: (a) => (
                <Link
                  href={`/paper-trading/${a.key}`}
                  className="flex items-center gap-2 font-medium whitespace-nowrap hover:underline"
                >
                  <span
                    className={cn("h-2.5 w-2.5 rounded-full", accountColor(a.key).swatch)}
                    aria-hidden
                  />
                  {a.meta.short}
                </Link>
              ),
            },
            {
              header: "Status",
              cell: (a) => (
                <Badge variant="outline" className={cn("whitespace-nowrap", STATUS[a.status].tone)}>
                  {STATUS[a.status].label}
                </Badge>
              ),
            },
            {
              header: "Qty",
              align: "right",
              cell: (a) => (a.qty ? a.qty.toLocaleString("en-IN") : "—"),
            },
            { header: "Cost", align: "right", cell: (a) => a.average_cost?.toFixed(2) ?? "—" },
            { header: "Days", align: "right", cell: (a) => a.days_held ?? "—" },
            {
              header: "Weight",
              align: "right",
              cell: (a) => (a.weight_pct === null ? "—" : `${a.weight_pct.toFixed(1)}%`),
            },
            {
              header: "P&L",
              align: "right",
              cell: (a) => (a.status === "never" ? "—" : <Money value={a.pnl} />),
            },
            { header: "P&L %", align: "right", cell: (a) => <Pct value={a.pnl_pct} /> },
            {
              header: "Effect on account",
              align: "right",
              cell: (a) =>
                a.status === "never" ? (
                  "—"
                ) : (
                  <span className={tone(a.pts)}>{ratio(a.pts, 2)} pts</span>
                ),
            },
            {
              header: "Why",
              className: "min-w-64 max-w-sm text-xs text-muted-foreground",
              cell: (a) => (
                <span className="line-clamp-2" title={a.why_bought ?? undefined}>
                  {a.why_sold ? `Sold: ${a.why_sold}. ` : ""}
                  {a.why_bought ?? (a.status === "never" ? whyNot(a.key, stock) : "—")}
                </span>
              ),
            },
          ]}
        />
      </Section>

      {stock.trade_analytics.length > 0 ? (
        <Section
          title="How each paper trade has travelled"
          blurb="Best and worst points while held (maximum favourable and adverse excursion), the share's move against the market over the same days. A trade that went well up and gave it back says the exit rules are too loose. One that went straight down says the entry was early."
        >
          <DataTable
            rows={stock.trade_analytics}
            rowKey={(x) => `${x.account}-${x.opened_on}`}
            columns={[
              { header: "Account", cell: (x) => <AccountChip k={x.account} /> },
              {
                header: "Held",
                cell: (x) => (
                  <span className="whitespace-nowrap">
                    {formatDate(x.opened_on, "UTC")} →{" "}
                    {x.closed_on ? formatDate(x.closed_on, "UTC") : "now"}
                  </span>
                ),
              },
              { header: "Entry", align: "right", cell: (x) => x.entry_price.toFixed(2) },
              { header: "Now / exit", align: "right", cell: (x) => x.last_price.toFixed(2) },
              { header: "Move", align: "right", cell: (x) => <Pct value={x.move_pct} /> },
              { header: "Market", align: "right", cell: (x) => <Pct value={x.market_pct} /> },
              { header: "Vs market", align: "right", cell: (x) => <Pct value={x.excess_pct} /> },
              { header: "Best (MFE)", align: "right", cell: (x) => <Pct value={x.mfe_pct} /> },
              { header: "Worst (MAE)", align: "right", cell: (x) => <Pct value={x.mae_pct} /> },
            ]}
          />
        </Section>
      ) : null}

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-2">
        <Section title="Technical picture" blurb="Trend, momentum and range on the daily closes.">
          {t.available ? (
            <div className="grid grid-cols-1 gap-3">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Mini label="EMA 21" value={t.ema21} close={t.close} />
                <Mini label="EMA 50" value={t.ema50} close={t.close} />
                <Mini label="EMA 200" value={t.ema200} close={t.close} />
                <div className="rounded-md border p-2">
                  <p className="text-xs text-muted-foreground">RSI 14</p>
                  <p className="font-semibold tabular-nums">{t.rsi14?.toFixed(1) ?? "—"}</p>
                  <p className="text-xs text-muted-foreground">
                    {t.rsi14 == null
                      ? ""
                      : t.rsi14 >= 70
                        ? "overbought"
                        : t.rsi14 <= 30
                          ? "oversold"
                          : "neutral"}
                  </p>
                </div>
              </div>
              <RangeStrip low={t.low_52w ?? 0} high={t.high_52w ?? 0} value={t.close ?? 0} />
              <div className="grid grid-cols-5 gap-2 text-center text-xs">
                {(t.returns ?? []).map((ret) => (
                  <div key={ret.label} className="rounded-md border p-2">
                    <p className="text-muted-foreground">{ret.label}</p>
                    <Pct value={ret.pct} digits={1} />
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                ATR {t.atr14?.toFixed(2) ?? "—"} ({t.atr_pct?.toFixed(2) ?? "—"}% a day) · 20-day
                average volume {t.average_volume_20?.toLocaleString("en-IN") ?? "—"} · turnover{" "}
                {t.average_turnover_20 ? npr(t.average_turnover_20) : "—"} · this week&apos;s volume{" "}
                {t.volume_ratio?.toFixed(2) ?? "—"}× normal
                {stock.profile?.trend?.summary ? ` · ${stock.profile.trend.summary}` : ""}
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Not enough price history.</p>
          )}
        </Section>

        <Section
          title="Risk"
          blurb="The share's own risk over the last 120 sessions, and what it means for the paper position."
        >
          <div className="grid grid-cols-2 gap-3">
            <Stat
              label="Volatility (annualised)"
              value={r.volatility_pct === null ? "—" : `${r.volatility_pct}%`}
              hint="typical yearly swing"
            />
            <Stat
              label="Beta / correlation"
              value={`${r.beta?.toFixed(2) ?? "—"} / ${r.correlation?.toFixed(2) ?? "—"}`}
              hint="to the whole market"
            />
            <Stat
              label="1-day 95% VaR"
              value={<Pct value={r.var95_pct} />}
              hint={
                r.var95_npr === null
                  ? "1 day in 20 is worse than this"
                  : `≈ ${npr(Math.abs(r.var95_npr))} on the paper position, 1 day in 20`
              }
            />
            <Stat
              label="Max drawdown, 1 year"
              value={<Pct value={r.max_drawdown_1y_pct} />}
              hint={`now ${r.from_peak_pct.toFixed(2)}% below its peak`}
            />
            <Stat
              label="Days to exit"
              value={r.days_to_exit === null ? "—" : r.days_to_exit.toFixed(1)}
              hint="selling a tenth of normal daily volume"
            />
            <Stat
              label="No-trade days"
              value={`${r.no_trade_days_60} of 60`}
              hint={r.no_trade_days_60 >= 5 ? "thin: exits can be slow" : "trades most days"}
            />
          </div>
        </Section>
      </div>

      <Section
        title="Future prospects"
        blurb={`${stock.prospects.note} Applied to today's close of ${stock.last_close?.toFixed(2)}: the bad tenth of outcomes (bear), the middle (base) and the good tenth (bull).`}
      >
        <Prospects
          horizons={stock.prospects.horizons}
          sessions={stock.prospects.sessions}
          from={stock.prospects.from}
        />
        {stock.scan && stock.scan.outlook.length > 0 ? (
          <div className="grid grid-cols-1 gap-2">
            <h3 className="text-sm font-semibold">
              Engine outlook for today&apos;s setup (scanner,{" "}
              {formatDate(stock.scan.scanned_on, "UTC")})
            </h3>
            <DataTable
              rows={stock.scan.outlook}
              rowKey={(o) => String(o.bars)}
              columns={[
                { header: "Horizon", cell: (o) => o.label },
                { header: "Cases", align: "right", cell: (o) => o.sample.toLocaleString("en-IN") },
                {
                  header: "Rose",
                  align: "right",
                  cell: (o) => (o.up_rate === null ? "—" : `${(o.up_rate * 100).toFixed(0)}%`),
                },
                {
                  header: "Middle move",
                  align: "right",
                  cell: (o) => <Pct value={o.median_move_pct} />,
                },
                {
                  header: "Low / high",
                  align: "right",
                  cell: (o) => (
                    <span>
                      <Pct value={o.low_move_pct} /> / <Pct value={o.high_move_pct} />
                    </span>
                  ),
                },
                {
                  header: "Price band",
                  align: "right",
                  cell: (o) =>
                    o.band_low === null || o.band_high === null
                      ? "—"
                      : `${o.band_low.toFixed(0)} – ${o.band_high.toFixed(0)}`,
                },
              ]}
            />
          </div>
        ) : null}
        {stock.profile?.quick_trend?.probability ? (
          <p className="rounded-md border px-3 py-2 text-sm">
            <strong>Quick-trend setup:</strong> {stock.profile.quick_trend.headline} Estimated win
            chance {stock.profile.quick_trend.probability.estimate_pct.toFixed(0)}% (
            {stock.profile.quick_trend.probability.low_pct.toFixed(0)}–
            {stock.profile.quick_trend.probability.high_pct.toFixed(0)}%), expected{" "}
            {ratio(stock.profile.quick_trend.probability.expected_r)}R a trade.
          </p>
        ) : null}
      </Section>

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-2">
        <Section
          title="Why the models like it, or don't"
          blurb="Today's rule checks for each investor style, and the quant model's strongest factors."
        >
          <div className="grid grid-cols-1 gap-3">
            <div className="rounded-md border p-3 text-sm">
              <p className="font-medium">
                Quant model:{" "}
                {stock.models.quant.percentile === null
                  ? "not ranked"
                  : `percentile ${stock.models.quant.percentile.toFixed(0)}`}
                {stock.models.quant.rank ? `, rank ${stock.models.quant.rank}` : ""}
              </p>
              {stock.models.quant.reasons.length ? (
                <p className="text-muted-foreground">
                  Lifted by: {stock.models.quant.reasons.map((x) => x.title).join(", ")}.
                </p>
              ) : null}
            </div>
            {stock.models.styles.map((s) => (
              <div key={s.key} className="rounded-md border p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link
                    href={`/paper-trading/${s.account}`}
                    className="flex items-center gap-2 font-medium hover:underline"
                  >
                    <span
                      className={cn("h-2.5 w-2.5 rounded-full", accountColor(s.account).swatch)}
                      aria-hidden
                    />
                    {s.investor}
                  </Link>
                  <span className="tabular-nums">
                    {s.score_pct === null ? "—" : `${s.score_pct.toFixed(0)}%`}
                    {s.score_pct !== null &&
                    s.first_score_pct !== null &&
                    s.first_score_pct !== s.score_pct ? (
                      <span className="text-xs text-muted-foreground">
                        {" "}
                        (was {s.first_score_pct.toFixed(0)}%)
                      </span>
                    ) : null}
                  </span>
                </div>
                {s.checks.length ? (
                  <ul className="mt-1 grid grid-cols-1 gap-0.5 text-xs">
                    {s.checks.map((c) => (
                      <li key={c.key} className="flex gap-2">
                        <span
                          aria-hidden
                          className={
                            c.passed
                              ? "text-emerald-700 dark:text-emerald-300"
                              : c.passed === false
                                ? "text-rose-700 dark:text-rose-300"
                                : "text-muted-foreground"
                          }
                        >
                          {c.passed ? "✓" : c.passed === false ? "✗" : "?"}
                        </span>
                        <span>
                          {c.label} <span className="text-muted-foreground">({c.value})</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Outside this style&apos;s top list today, so its rule-by-rule checks are not
                    stored.
                  </p>
                )}
              </div>
            ))}
          </div>
        </Section>

        <div className="grid grid-cols-1 content-start gap-8">
          <SizingTool
            stock={stock}
            plan={plan}
            liveStop={liveAlpha?.trail_price ?? liveAlpha?.stop_price ?? null}
          />
          {stock.scan ? (
            <Section
              title="Scanner's read"
              blurb={`Latest daily scan, ${formatDate(stock.scan.scanned_on, "UTC")}.`}
            >
              <div className="grid grid-cols-1 gap-2 rounded-md border p-3 text-sm">
                <p>
                  <strong className="uppercase">{stock.scan.decision ?? "—"}</strong>
                  {stock.scan.setup_score !== null
                    ? ` · setup score ${stock.scan.setup_score}`
                    : ""}
                  {stock.scan.bias ? ` · ${stock.scan.bias}` : ""}
                  {stock.scan.structure ? ` · ${stock.scan.structure}` : ""}
                </p>
                {stock.scan.rationale ? (
                  <p className="text-muted-foreground">{stock.scan.rationale}</p>
                ) : null}
                {plan ? (
                  <p>
                    Plan: {plan.entry_type} entry {plan.entry_price.toFixed(2)}, stop{" "}
                    {plan.stop_price.toFixed(2)}, targets{" "}
                    {plan.targets.map((x) => x.toFixed(2)).join(" / ")} · reward to risk{" "}
                    {plan.rr_net.toFixed(2)} after costs
                  </p>
                ) : null}
                {stock.scan.levels.length ? (
                  <p className="text-xs text-muted-foreground">
                    Key levels:{" "}
                    {stock.scan.levels
                      .slice(0, 6)
                      .map((l) => `${l.type} ${l.price_low.toFixed(0)}–${l.price_high.toFixed(0)}`)
                      .join(" · ")}
                  </p>
                ) : null}
                {stock.scan.warnings.map((w) => (
                  <p key={w} className="text-xs text-amber-800 dark:text-amber-300">
                    ⚠ {w}
                  </p>
                ))}
              </div>
            </Section>
          ) : null}
        </div>
      </div>

      {p.ledger.length > 0 || p.pending.length > 0 ? (
        <Section title="Every paper order in this share" blurb="Across all accounts, newest first.">
          <DataTable
            rows={[
              ...p.pending.map((o) => ({
                ...o,
                date: "next open",
                qty: o.qty ?? 0,
                price: 0,
                gross: 0,
                fees: 0,
                tax: 0,
                waiting: true,
              })),
              ...p.ledger.map((l) => ({ ...l, waiting: false })),
            ]}
            rowKey={(l) => `${l.account}-${l.date}-${l.side}`}
            columns={[
              {
                header: "Date",
                cell: (l) => (
                  <span className="whitespace-nowrap">
                    {l.waiting ? "Next open" : formatDate(l.date, "UTC")}
                  </span>
                ),
              },
              { header: "Account", cell: (l) => <AccountChip k={l.account} /> },
              {
                header: "Side",
                cell: (l) => (
                  <span className="text-xs font-medium uppercase">
                    {l.side}
                    {l.waiting ? " (waiting)" : ""}
                  </span>
                ),
              },
              {
                header: "Qty",
                align: "right",
                cell: (l) => (l.qty ? l.qty.toLocaleString("en-IN") : "—"),
              },
              {
                header: "Price",
                align: "right",
                cell: (l) => (l.price ? l.price.toFixed(2) : "—"),
              },
              { header: "Amount", align: "right", cell: (l) => (l.gross ? npr(l.gross) : "—") },
              {
                header: "Costs",
                align: "right",
                cell: (l) => (l.fees || l.tax ? npr(l.fees + l.tax, true) : "—"),
              },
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
      ) : null}

      <p className="text-xs text-muted-foreground">
        Paper trading only: no orders are sent anywhere. Prospects are this share&apos;s own past,
        before costs and on unadjusted prices (moves over 150% are dropped as bonus or rights
        adjustments). They describe a range, not a forecast. Read the company&apos;s filings before
        acting on any of this.
      </p>
    </div>
  );
}

/** Why an account never bought this share, in its own terms. */
function whyNot(key: AccountKey, stock: PaperStock): string {
  if (key === "alpha") return "Not chosen by an alpha review (top ten on the quant score).";
  if (key === "quant") {
    const q = stock.models.quant.percentile;
    return q === null
      ? "Not ranked by the quant model."
      : `Percentile ${q.toFixed(0)}: outside the top 20 at its rebalances.`;
  }
  const style = stock.models.styles.find((s) => s.account === key);
  const score = style?.score_pct;
  if (score === null || score === undefined) return "Not scored by this style.";
  return score >= 80
    ? `Scores ${score.toFixed(0)}%, but was outside the style's top list or the account was full.`
    : `Scores ${score.toFixed(0)}%, below the 80% buy line.`;
}

function BalanceBadge({ balance }: { balance: PaperStock["balance"] }) {
  const toneClass =
    balance.tone === "good"
      ? "border-emerald-600/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
      : balance.tone === "bad"
        ? "border-rose-600/40 bg-rose-500/10 text-rose-800 dark:text-rose-300"
        : "border-muted-foreground/30 bg-muted text-foreground";
  const icon = balance.tone === "good" ? "▲" : balance.tone === "bad" ? "▼" : "◆";
  return (
    <Badge variant="outline" className={cn("gap-1 whitespace-nowrap", toneClass)}>
      <span aria-hidden>{icon}</span>
      {balance.label} ({balance.for} for · {balance.against} against)
    </Badge>
  );
}

function EvidenceList({
  title,
  lines,
  positive,
}: {
  title: string;
  lines: EvidenceLine[];
  positive: boolean;
}) {
  return (
    <section
      className={cn(
        "grid content-start gap-2 rounded-lg border p-4",
        positive ? "border-emerald-600/30 bg-emerald-500/5" : "border-rose-600/30 bg-rose-500/5",
      )}
    >
      <h3 className="font-semibold">
        <span aria-hidden>{positive ? "✓ " : "✗ "}</span>
        {title}
      </h3>
      {lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing measured points this way right now.</p>
      ) : (
        <ul className="grid gap-1.5 text-sm">
          {lines.map((l) => (
            <li key={l.text} className="grid grid-cols-[1fr_auto] gap-3">
              <span>{l.text}</span>
              <span className="text-xs whitespace-nowrap text-muted-foreground">{l.source}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AccountChip({ k }: { k: AccountKey }) {
  const names: Record<string, string> = {
    alpha: "Alpha",
    quant: "Quant",
    "style-buffett": "Buffett",
    "style-graham": "Graham",
    "style-templeton": "Templeton",
    "style-simons": "Simons",
    "style-momentum": "Momentum",
  };
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className={cn("h-2 w-2 rounded-full", accountColor(k).swatch)} aria-hidden />
      {names[k] ?? k}
    </span>
  );
}

function Mini({
  label,
  value,
  close,
}: {
  label: string;
  value: number | null | undefined;
  close: number | undefined;
}) {
  const above = value != null && close != null ? close >= value : null;
  return (
    <div className="rounded-md border p-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-semibold tabular-nums">{value?.toFixed(2) ?? "—"}</p>
      <p className={cn("text-xs", above === null ? "text-muted-foreground" : tone(above ? 1 : -1))}>
        {above === null ? "—" : above ? "▲ price above" : "▼ price below"}
      </p>
    </div>
  );
}

function RangeStrip({ low, high, value }: { low: number; high: number; value: number }) {
  const pos = high > low ? Math.min(100, Math.max(0, ((value - low) / (high - low)) * 100)) : 50;
  return (
    <div className="grid gap-1">
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>52-week low {low.toFixed(2)}</span>
        <span>{pos.toFixed(0)}% of the range</span>
        <span>high {high.toFixed(2)}</span>
      </div>
      <div
        className="relative h-2 rounded-full bg-muted"
        role="img"
        aria-label={`Price at ${pos.toFixed(0)}% of its 52-week range`}
      >
        <span
          className="absolute inset-y-0 left-0 rounded-full bg-[#2a78d6]/30"
          style={{ width: `${pos}%` }}
        />
        <span
          className="absolute top-1/2 h-4 w-1 -translate-y-1/2 rounded bg-foreground"
          style={{ left: `calc(${pos}% - 2px)` }}
        />
      </div>
    </div>
  );
}

function Prospects({
  horizons,
  sessions,
  from,
}: {
  horizons: ProspectHorizon[];
  sessions: number;
  from: string | null;
}) {
  const ok = horizons.filter((h) => h.enough);
  if (ok.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Not enough history ({sessions} sessions) for a range.
      </p>
    );
  }
  const lo = Math.min(...ok.map((h) => h.p10_pct ?? 0), -1);
  const hi = Math.max(...ok.map((h) => h.p90_pct ?? 0), 1);
  const x = (v: number) => ((v - lo) / (hi - lo)) * 100;
  return (
    <div className="grid grid-cols-1 gap-3">
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Over the next</th>
              <th className="px-3 py-2 text-right font-medium">Rose</th>
              <th className="min-w-48 px-3 py-2 text-left font-medium">
                Range of outcomes (10th–90th, box 25th–75th)
              </th>
              <th className="px-3 py-2 text-right font-medium">Bear</th>
              <th className="px-3 py-2 text-right font-medium">Base</th>
              <th className="px-3 py-2 text-right font-medium">Bull</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {ok.map((h) => (
              <tr key={h.sessions}>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  {h.label}
                  <span className="block text-xs text-muted-foreground">
                    {h.windows.toLocaleString("en-IN")} windows
                  </span>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{h.up_pct?.toFixed(0)}%</td>
                <td className="px-3 py-2.5">
                  <div
                    className="relative h-5"
                    role="img"
                    aria-label={`${h.label}: ${h.p10_pct}% to ${h.p90_pct}%, middle ${h.median_pct}%`}
                  >
                    <span
                      className="absolute top-1/2 h-px -translate-y-1/2 bg-muted-foreground/60"
                      style={{
                        left: `${x(h.p10_pct ?? 0)}%`,
                        width: `${x(h.p90_pct ?? 0) - x(h.p10_pct ?? 0)}%`,
                      }}
                    />
                    <span
                      className="absolute top-1 bottom-1 rounded-sm bg-[#2a78d6]/25 ring-1 ring-[#2a78d6]/50"
                      style={{
                        left: `${x(h.p25_pct ?? 0)}%`,
                        width: `${x(h.p75_pct ?? 0) - x(h.p25_pct ?? 0)}%`,
                      }}
                    />
                    <span
                      className="absolute top-0 bottom-0 w-0.5 bg-foreground"
                      style={{ left: `${x(h.median_pct ?? 0)}%` }}
                    />
                    <span
                      className="absolute top-0 bottom-0 w-px border-l border-dashed border-muted-foreground"
                      style={{ left: `${x(0)}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
                    <span>{h.p10_pct?.toFixed(1)}%</span>
                    <span>middle {h.median_pct?.toFixed(1)}%</span>
                    <span>{h.p90_pct?.toFixed(1)}%</span>
                  </div>
                </td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums text-rose-700 dark:text-rose-300">
                  {h.bear_price?.toFixed(2)}
                </td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">
                  {h.base_price?.toFixed(2)}
                </td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums text-emerald-700 dark:text-emerald-300">
                  {h.bull_price?.toFixed(2)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        From {sessions.toLocaleString("en-IN")} sessions
        {from ? ` since ${formatDate(from, "UTC")}` : ""}. The dashed line is zero.
      </p>
    </div>
  );
}

/** Size a real trade from the paper evidence: risk-based shares with NEPSE costs. */
function SizingTool({
  stock,
  plan,
  liveStop,
}: {
  stock: PaperStock;
  plan: NonNullable<PaperStock["scan"]>["plans"][number] | null;
  liveStop: number | null;
}) {
  const close = stock.last_close ?? 0;
  const atr = stock.technicals.atr14 ?? close * 0.02;
  const monthBull = stock.prospects.horizons.find((h) => h.sessions === 20)?.bull_price ?? null;
  const defaults = {
    account: String(Math.round(stock.capital)),
    risk: "1",
    entry: (plan?.entry_price ?? close).toFixed(2),
    stop: (plan?.stop_price ?? liveStop ?? close - 2 * atr).toFixed(2),
    target: (plan?.targets[0] ?? monthBull ?? close * 1.1).toFixed(2),
  };
  const [f, setF] = useState(defaults);
  const num = (v: string) => Number(v.replace(/[^0-9.]/g, "")) || 0;
  const math = tradeMath({
    entry: num(f.entry),
    stop: num(f.stop),
    target: num(f.target) || null,
    account: num(f.account),
    riskPct: num(f.risk),
    maxPositionPct: 25,
  });
  const field = (key: keyof typeof f, label: string) => (
    <label className="grid gap-1 text-xs text-muted-foreground">
      {label}
      <Input
        inputMode="decimal"
        className="h-8 tabular-nums"
        value={f[key]}
        onChange={(e) => setF((cur) => ({ ...cur, [key]: e.target.value }))}
      />
    </label>
  );
  return (
    <Section
      title="Position sizing"
      blurb={`Turn the paper evidence into a real-size order. Stop defaults to ${plan ? "the scanner's plan" : liveStop ? "the alpha portfolio's live stop" : "two ATRs below the close"}; target to ${plan ? "the plan's first target" : "the one-month bull case"}. Size is capped at 25% of the account.`}
    >
      <div className="grid grid-cols-1 gap-3 rounded-md border p-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {field("account", "Account (NPR)")}
          {field("risk", "Risk per trade %")}
          {field("entry", "Entry")}
          {field("stop", "Stop")}
          {field("target", "Target")}
        </div>
        {math ? (
          <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
            <Out label="Shares (lots of 10)" value={math.shares.toLocaleString("en-IN")} />
            <Out label="Money needed" value={npr(math.cost)} />
            <Out label="Break-even" value={math.breakEven.toFixed(2)} />
            <Out label="Loss at stop" value={npr(math.lossAtStop)} tone="bad" />
            <Out
              label="Profit at target"
              value={math.profitAtTarget === null ? "—" : npr(math.profitAtTarget)}
              tone="good"
            />
            <Out
              label="Reward : risk"
              value={math.rewardRisk === null ? "—" : `${math.rewardRisk.toFixed(2)} : 1`}
            />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Set a stop below the entry and an account size to size the trade.
          </p>
        )}
        {math?.limitedBy && math.limitedBy !== "risk" ? (
          <p className="text-xs text-muted-foreground">
            Size limited by{" "}
            {math.limitedBy === "position" ? "the 25% position cap" : math.limitedBy}.
          </p>
        ) : null}
      </div>
    </Section>
  );
}

function Out({ label, value, tone: t }: { label: string; value: string; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-md bg-muted/40 px-2 py-1.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={cn(
          "font-semibold tabular-nums",
          t === "good" && "text-emerald-700 dark:text-emerald-300",
          t === "bad" && "text-rose-700 dark:text-rose-300",
        )}
      >
        {value}
      </p>
    </div>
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
