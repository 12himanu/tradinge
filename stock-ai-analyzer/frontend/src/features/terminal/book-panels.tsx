"use client";

import { Bell, BellRing, Plus, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Heatmap } from "@/features/reports/charts";
import { cn } from "@/lib/utils";

import {
  useAlertAction,
  useAlerts,
  useBook,
  useScreenUniverse,
  useWatchlistAction,
  useWatchlists,
  type AlertKind,
} from "./api";
import { ALERT_KINDS, describeAlert, freshNotices } from "./alerts";
import { crore, int, num, pct, tone } from "./format";
import { Note, type PickSymbol } from "./monitor-panels";

const input =
  "rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-zinc-200 focus:border-amber-500 focus:outline-none";
const button =
  "inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-0.5 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40";

function npr(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : `NPR ${int(value)}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function Tile({
  label,
  value,
  sub,
  valueTone,
}: {
  label: string;
  value: string;
  sub?: string;
  valueTone?: string;
}) {
  return (
    <div className="rounded border border-zinc-800 bg-zinc-900/60 px-2 py-1.5">
      <dt className="font-sans text-[11px] text-zinc-500">{label}</dt>
      <dd className={cn("text-base text-zinc-100", valueTone)}>{value}</dd>
      {sub ? <dd className="font-sans text-[11px] text-zinc-600">{sub}</dd> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------- WL

export function WatchlistPanel({ args, onPick }: { args?: string | null; onPick: PickSymbol }) {
  const lists = useWatchlists();
  const universe = useScreenUniverse();
  const action = useWatchlistAction();
  const [chosen, setChosen] = useState<number | null>(null);
  const [newName, setNewName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [note, setNote] = useState<string | null>(null);

  const wanted = (args ?? "").trim().toLowerCase();
  const list =
    lists.data?.find((l) => l.id === chosen) ??
    (wanted ? lists.data?.find((l) => l.name.toLowerCase() === wanted) : undefined) ??
    lists.data?.[0];
  const quotes = useMemo(
    () => new Map((universe.data?.rows ?? []).map((r) => [r.symbol, r])),
    [universe.data],
  );

  if (lists.isPending) return <Note>Loading your watchlists…</Note>;
  if (lists.error) return <Note bad>{lists.error.message}</Note>;

  async function run(next: Parameters<typeof action.mutateAsync>[0], done?: string) {
    try {
      await action.mutateAsync(next);
      setNote(done ?? null);
      return true;
    } catch (error) {
      setNote(errorText(error));
      return false;
    }
  }

  return (
    <div className="text-xs">
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-2">
        {lists.data.length > 0 ? (
          <>
            <label htmlFor="wl-list" className="sr-only">
              Watchlist
            </label>
            <select
              id="wl-list"
              className={input}
              value={list?.id ?? ""}
              onChange={(e) => setChosen(Number(e.target.value))}
            >
              {lists.data.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.symbols.length})
                </option>
              ))}
            </select>
          </>
        ) : null}
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const name = newName.trim();
            if (name !== "") void run({ type: "create", name }).then((ok) => ok && setNewName(""));
          }}
        >
          <label htmlFor="wl-new" className="sr-only">
            New watchlist name
          </label>
          <input
            id="wl-new"
            className={cn(input, "w-28")}
            placeholder="New list"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <button
            type="submit"
            className={button}
            disabled={action.isPending || newName.trim() === ""}
          >
            <Plus className="size-3.5" aria-hidden /> List
          </button>
        </form>
        {list ? (
          <>
            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                const s = symbol.trim().toUpperCase();
                if (s !== "")
                  void run({ type: "add", id: list.id, symbol: s }).then(
                    (ok) => ok && setSymbol(""),
                  );
              }}
            >
              <label htmlFor="wl-add" className="sr-only">
                Add a share
              </label>
              <input
                id="wl-add"
                className={cn(input, "w-24 font-mono uppercase")}
                placeholder="Symbol"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
              />
              <button
                type="submit"
                className={button}
                disabled={action.isPending || symbol.trim() === ""}
              >
                <Plus className="size-3.5" aria-hidden /> Add
              </button>
            </form>
            <button
              type="button"
              className={cn(button, "ml-auto")}
              onClick={() => {
                if (window.confirm(`Delete the watchlist "${list.name}"?`))
                  void run({ type: "delete", id: list.id }, `Deleted "${list.name}".`);
              }}
            >
              <Trash2 className="size-3.5" aria-hidden /> Delete list
            </button>
          </>
        ) : null}
      </div>
      {note ? <p className="px-3 pb-1 text-amber-300">{note}</p> : null}

      {!list ? (
        <Note>No watchlists yet. Name one above, then add shares to it.</Note>
      ) : list.symbols.length === 0 ? (
        <Note>&ldquo;{list.name}&rdquo; is empty. Add a symbol above.</Note>
      ) : (
        <table className="w-full font-mono tabular-nums">
          <thead className="text-[11px] text-zinc-500">
            <tr className="border-b border-zinc-800">
              <th className="px-3 py-1 text-left font-normal">Symbol</th>
              <th className="px-2 py-1 text-right font-normal">Last</th>
              <th className="px-2 py-1 text-right font-normal">1D</th>
              <th className="px-2 py-1 text-right font-normal">1M</th>
              <th className="px-2 py-1 text-right font-normal">Vol ×</th>
              <th className="px-2 py-1 text-right font-normal">RSI</th>
              <th className="px-2 py-1 text-right font-normal">Scan</th>
              <th className="px-2 py-1" />
            </tr>
          </thead>
          <tbody>
            {list.symbols.map((s) => {
              const q = quotes.get(s);
              return (
                <tr key={s} className="border-b border-zinc-900 hover:bg-zinc-900">
                  <td className="px-3 py-0.5">
                    <button
                      type="button"
                      className="text-amber-200"
                      title={q?.name}
                      onClick={() => onPick(s)}
                    >
                      {s}
                    </button>
                  </td>
                  <td className="px-2 py-0.5 text-right text-zinc-100">{num(q?.close)}</td>
                  <td className={cn("px-2 py-0.5 text-right", tone(q?.change_pct))}>
                    {q ? (q.traded ? pct(q.change_pct) : "no trade") : "—"}
                  </td>
                  <td className={cn("px-2 py-0.5 text-right", tone(q?.return_1m_pct))}>
                    {pct(q?.return_1m_pct)}
                  </td>
                  <td className="px-2 py-0.5 text-right text-zinc-300">
                    {q?.volume_ratio == null ? "—" : `${q.volume_ratio.toFixed(1)}×`}
                  </td>
                  <td className="px-2 py-0.5 text-right text-zinc-300">
                    {q?.rsi14 == null ? "—" : q.rsi14.toFixed(0)}
                  </td>
                  <td className="px-2 py-0.5 text-right text-zinc-300">
                    {q?.decision ? q.decision.toUpperCase() : "—"}
                  </td>
                  <td className="px-2 py-0.5 text-right">
                    <button
                      type="button"
                      aria-label={`Remove ${s}`}
                      className="rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                      onClick={() => void run({ type: "remove", id: list.id, symbol: s })}
                    >
                      <X className="size-3.5" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="px-3 py-2 text-[11px] text-zinc-600">
        End-of-day quotes as of {universe.data?.as_of ?? "—"}. Type WL &lt;name&gt; to open a list
        by name.
      </p>
    </div>
  );
}

// -------------------------------------------------------------------------------------- PORT

export function PortfolioPanel({ onPick }: { onPick: PickSymbol }) {
  const book = useBook();
  if (book.isPending) return <Note>Pricing your open trades…</Note>;
  if (book.error) return <Note bad>{book.error.message}</Note>;
  const { positions, risk, totals, sectors, heat, unpriced } = book.data;

  if (positions.length === 0) {
    return (
      <Note>
        No open trades in your journal
        {unpriced.length ? ` with prices (${unpriced.join(", ")} have none)` : ""}. PORT reads the
        journal&apos;s open positions.
      </Note>
    );
  }

  const pnlPct = totals && totals.cost > 0 ? (totals.unrealised_pnl / totals.cost) * 100 : null;

  return (
    <div className="space-y-3 p-3 text-xs">
      <dl className="grid grid-cols-2 gap-2 font-mono tabular-nums sm:grid-cols-4">
        <Tile
          label="Market value"
          value={npr(totals?.market_value)}
          sub={`cost ${npr(totals?.cost)}`}
        />
        <Tile
          label="Unrealised P&L"
          value={npr(totals?.unrealised_pnl)}
          valueTone={tone(totals?.unrealised_pnl)}
          sub={`${pct(pnlPct)} · selling now costs ${npr(totals?.exit_costs)}`}
        />
        <Tile
          label="1-day 95% VaR"
          value={risk?.var_95_value == null ? "—" : npr(risk.var_95_value)}
          sub={
            risk?.var_95_pct == null
              ? `needs 60 common sessions (has ${risk?.sessions ?? 0})`
              : `${risk.var_95_pct.toFixed(2)}% · ${risk.sessions} sessions`
          }
        />
        <Tile
          label="Average of the worst 5% of days"
          value={risk?.cvar_95_value == null ? "—" : npr(risk.cvar_95_value)}
          sub={risk?.worst_day_pct == null ? undefined : `worst day ${pct(risk.worst_day_pct)}`}
        />
        <Tile
          label="Beta vs NEPSE"
          value={risk?.beta == null ? "—" : risk.beta.toFixed(2)}
          sub={`${risk?.benchmark_sessions ?? 0} sessions`}
        />
        <Tile
          label="Volatility / year"
          value={
            risk?.annual_volatility_pct == null ? "—" : `${risk.annual_volatility_pct.toFixed(1)}%`
          }
        />
        <Tile
          label="Spread"
          value={risk ? `${risk.effective_holdings.toFixed(1)} effective` : "—"}
          sub={
            risk ? `largest position ${risk.largest_weight_pct.toFixed(0)}% of the book` : undefined
          }
        />
        <Tile
          label="Risk to your stops"
          value={heat.heat_pct === null ? npr(heat.total_risk) : `${heat.heat_pct.toFixed(1)}%`}
          valueTone={heat.status === "over" ? "text-rose-300" : undefined}
          sub={
            heat.heat_pct === null
              ? "set an account size to see %"
              : `of the account · limit ${heat.limit_pct}%`
          }
        />
      </dl>
      {heat.note ? (
        <p className={cn(heat.status === "over" ? "text-rose-300" : "text-zinc-400")}>
          {heat.note}
        </p>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full font-mono tabular-nums">
          <thead className="text-[11px] text-zinc-500">
            <tr className="border-b border-zinc-800">
              <th className="px-2 py-1 text-left font-normal">Position</th>
              <th className="px-2 py-1 text-right font-normal">Qty</th>
              <th className="px-2 py-1 text-right font-normal">Avg entry</th>
              <th className="px-2 py-1 text-right font-normal">Last</th>
              <th className="px-2 py-1 text-right font-normal">Value</th>
              <th className="px-2 py-1 text-right font-normal">P&amp;L</th>
              <th className="px-2 py-1 text-right font-normal">Weight</th>
              <th className="px-2 py-1 text-right font-normal">Beta</th>
            </tr>
          </thead>
          <tbody>
            {positions.map((p) => {
              const h = risk?.holdings.find((x) => x.key === p.key);
              return (
                <tr key={p.key} className="border-b border-zinc-900 hover:bg-zinc-900">
                  <td className="px-2 py-0.5">
                    <button
                      type="button"
                      className="text-amber-200"
                      title={`${p.name} · ${p.trades} trade(s)`}
                      onClick={() => onPick(p.symbol)}
                    >
                      {p.symbol}
                    </button>
                    {p.side === "short" ? (
                      <span className="ml-1 text-[11px] text-rose-300">short</span>
                    ) : null}
                  </td>
                  <td className="px-2 py-0.5 text-right text-zinc-300">{int(p.quantity)}</td>
                  <td className="px-2 py-0.5 text-right text-zinc-300">{num(p.average_entry)}</td>
                  <td
                    className="px-2 py-0.5 text-right text-zinc-100"
                    title={`as of ${p.last_date}`}
                  >
                    {num(p.last_close)}
                  </td>
                  <td className="px-2 py-0.5 text-right text-zinc-300">{int(p.market_value)}</td>
                  <td className={cn("px-2 py-0.5 text-right", tone(p.unrealised_pnl))}>
                    {int(p.unrealised_pnl)}{" "}
                    <span className="text-[11px]">({pct(p.unrealised_pct)})</span>
                  </td>
                  <td className="px-2 py-0.5 text-right text-zinc-300">
                    {h ? `${h.weight_pct.toFixed(1)}%` : "—"}
                  </td>
                  <td className="px-2 py-0.5 text-right text-zinc-300">
                    {h?.beta == null ? "—" : h.beta.toFixed(2)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div>
          <p className="mb-1 text-[11px] uppercase tracking-wider text-zinc-500">Sector weights</p>
          <ul className="space-y-1">
            {sectors.map((s) => (
              <li key={s.sector}>
                <div className="flex justify-between text-zinc-300">
                  <span className="truncate">{s.sector}</span>
                  <span className="font-mono tabular-nums">
                    {s.weight_pct.toFixed(1)}% · {crore(s.value)}
                  </span>
                </div>
                <div className="mt-0.5 h-1.5 rounded bg-zinc-800" aria-hidden>
                  <div
                    className={cn(
                      "h-1.5 rounded",
                      s.weight_pct > 40 ? "bg-rose-400" : "bg-amber-400",
                    )}
                    style={{ width: `${s.weight_pct}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
          {sectors[0]?.weight_pct > 40 ? (
            <p className="mt-1 text-rose-300">
              {sectors[0].weight_pct.toFixed(0)}% sits in {sectors[0].sector}: NEPSE sectors tend to
              fall together.
            </p>
          ) : null}
        </div>
        {risk && risk.correlation.keys.length >= 2 ? (
          <div>
            <p className="mb-1 text-[11px] uppercase tracking-wider text-zinc-500">
              How your holdings move together
            </p>
            <Heatmap
              labels={risk.correlation.keys}
              values={risk.correlation.matrix}
              label={`Correlation of daily returns, last ${risk.correlation.sessions} common sessions`}
            />
          </div>
        ) : null}
      </div>

      <p className="text-[11px] text-zinc-600">
        VaR replays today&apos;s positions over the last {risk?.sessions ?? 0} common sessions. On 1
        day in 20 the book lost at least the VaR figure; the next tile is the average loss on those
        days. It describes the past year, not a promise: NEPSE can gap through it. Selling costs use
        NEPSE&apos;s fee schedule; capital gains tax is left out.
        {unpriced.length ? ` No prices for: ${unpriced.join(", ")}.` : ""}
      </p>
    </div>
  );
}

// -------------------------------------------------------------------------------------- ALRT

export function AlertsPanel({ symbol }: { symbol: string | null }) {
  const alerts = useAlerts();
  const action = useAlertAction();
  const [target, setTarget] = useState(symbol ?? "");
  const [kind, setKind] = useState<AlertKind>("price_above");
  const [threshold, setThreshold] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [permission, setPermission] = useState<string>(() =>
    typeof Notification === "undefined" ? "unsupported" : Notification.permission,
  );

  const def = ALERT_KINDS.find((k) => k.kind === kind) ?? ALERT_KINDS[0];
  if (alerts.isPending) return <Note>Loading alerts…</Note>;
  if (alerts.error) return <Note bad>{alerts.error.message}</Note>;
  const data = alerts.data;

  async function create() {
    const value = def.unit === null ? null : Number(threshold);
    if (def.unit !== null && !(value !== null && value > 0)) {
      setNote("Enter a number above zero.");
      return;
    }
    try {
      await action.mutateAsync({
        type: "create",
        symbol: target.trim().toUpperCase(),
        kind,
        threshold: value,
      });
      setNote("Alert saved. It is checked after each evening's sync and scan.");
      setThreshold("");
    } catch (error) {
      setNote(errorText(error));
    }
  }

  return (
    <div className="space-y-2 text-xs">
      <form
        className="flex flex-wrap items-center gap-1.5 px-3 pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label htmlFor="alrt-symbol" className="sr-only">
          Share
        </label>
        <input
          id="alrt-symbol"
          className={cn(input, "w-24 font-mono uppercase")}
          placeholder="Symbol"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
        />
        <label htmlFor="alrt-kind" className="sr-only">
          When
        </label>
        <select
          id="alrt-kind"
          className={input}
          value={kind}
          onChange={(e) => setKind(e.target.value as AlertKind)}
        >
          {ALERT_KINDS.map((k) => (
            <option key={k.kind} value={k.kind}>
              {k.label}
            </option>
          ))}
        </select>
        {def.unit !== null ? (
          <>
            <label htmlFor="alrt-threshold" className="sr-only">
              Threshold
            </label>
            <input
              id="alrt-threshold"
              type="number"
              step="any"
              min="0"
              className={cn(input, "w-24 font-mono")}
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
            />
            <span className="text-zinc-500">{def.unit}</span>
          </>
        ) : null}
        <button
          type="submit"
          className={button}
          disabled={action.isPending || target.trim() === ""}
        >
          <Plus className="size-3.5" aria-hidden /> Alert
        </button>
        {permission === "default" ? (
          <button
            type="button"
            className={cn(button, "ml-auto")}
            onClick={() => void Notification.requestPermission().then(setPermission)}
          >
            <BellRing className="size-3.5" aria-hidden /> Desktop notifications
          </button>
        ) : null}
      </form>
      {note ? <p className="px-3 text-amber-300">{note}</p> : null}

      <div className="grid grid-cols-1 gap-3 px-3 lg:grid-cols-2">
        <div>
          <p className="mb-1 text-[11px] uppercase tracking-wider text-zinc-500">
            Your alerts ({data.alerts.length})
          </p>
          {data.alerts.length === 0 ? (
            <p className="text-zinc-500">
              None yet. Stops and targets on open journal trades are watched without one.
            </p>
          ) : (
            <ul className="divide-y divide-zinc-900">
              {data.alerts.map((a) => (
                <li key={a.id} className="flex items-center gap-2 py-1">
                  <span
                    className={cn(
                      "size-1.5 rounded-full",
                      a.active ? "bg-emerald-400" : "bg-zinc-600",
                    )}
                    aria-hidden
                  />
                  <span className={cn("flex-1", a.active ? "text-zinc-200" : "text-zinc-500")}>
                    {describeAlert(a)}
                    {!a.active
                      ? " · fired, now off"
                      : a.last_triggered_on
                        ? ` · last ${a.last_triggered_on}`
                        : ""}
                  </span>
                  <button
                    type="button"
                    aria-label={`Delete alert: ${describeAlert(a)}`}
                    className="rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                    onClick={() => action.mutate({ type: "delete", id: a.id })}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between">
            <p className="text-[11px] uppercase tracking-wider text-zinc-500">
              Notifications{data.unread ? ` · ${data.unread} new` : ""}
            </p>
            {data.unread ? (
              <button
                type="button"
                className="text-[11px] text-zinc-400 underline"
                onClick={() => action.mutate({ type: "read" })}
              >
                Mark all read
              </button>
            ) : null}
          </div>
          {data.notifications.length === 0 ? (
            <p className="text-zinc-500">Nothing has fired yet.</p>
          ) : (
            <ul className="space-y-1">
              {data.notifications.map((n) => (
                <li
                  key={n.id}
                  className={cn(
                    "rounded px-1.5 py-1",
                    n.read ? "text-zinc-400" : "bg-amber-500/10 text-zinc-100",
                  )}
                >
                  <span className="mr-1 font-mono text-[11px] text-zinc-500">{n.session}</span>
                  {n.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <p className="px-3 pb-2 text-[11px] text-zinc-600">
        Checked once each evening against the session&apos;s close, after the sync and scan: these
        are end-of-day alerts, not intraday ones. Price crosses fire once and switch off; the others
        fire on every session that meets them.
      </p>
    </div>
  );
}

// ------------------------------------------------------------------------------------- bell

const SEEN_KEY = "terminal.lastAnnouncedNotice";

/** The header's unread count, and a desktop notification for anything new if allowed. */
export function AlertBell({ onOpen }: { onOpen: () => void }) {
  const alerts = useAlerts();
  const notices = alerts.data?.notifications;

  useEffect(() => {
    if (!notices || typeof Notification === "undefined" || Notification.permission !== "granted")
      return;
    const last = Number(window.localStorage.getItem(SEEN_KEY) ?? "0");
    const fresh = freshNotices(notices, last);
    // The first load after enabling only records where we are, so old notices do not all pop up.
    if (last > 0)
      for (const n of fresh.slice(0, 3))
        new Notification("NEPSE terminal", { body: n.message, tag: `notice-${n.id}` });
    const newest = Math.max(last, ...notices.map((n) => n.id));
    window.localStorage.setItem(SEEN_KEY, String(newest));
  }, [notices]);

  const unread = alerts.data?.unread ?? 0;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="relative rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
      aria-label={unread ? `${unread} new alert notifications` : "Alerts"}
      title="Alerts (ALRT)"
    >
      <Bell className="size-4" aria-hidden />
      {unread ? (
        <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-amber-500 px-1 text-center font-mono text-[10px] leading-4 text-black">
          {unread > 99 ? "99+" : unread}
        </span>
      ) : null}
    </button>
  );
}
