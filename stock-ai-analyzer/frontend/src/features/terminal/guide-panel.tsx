"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { VIEWS, type ViewKey } from "./layout";

/**
 * GUIDE: the terminal explained for someone who has never used one. Plain words, one routine,
 * and buttons that do each step, so no function code has to be learnt first.
 */
export function GuidePanel({
  symbol,
  onView,
}: {
  symbol: string | null;
  onView: (key: ViewKey) => void;
}) {
  const view = (key: ViewKey) => {
    const v = VIEWS.find((item) => item.key === key)!;
    return (
      <button
        type="button"
        onClick={() => onView(key)}
        className="rounded border border-amber-500/50 px-1.5 py-0.5 text-amber-300 hover:bg-amber-500/10"
      >
        {v.label}
      </button>
    );
  };

  return (
    <div className="space-y-4 p-3 text-sm leading-relaxed text-zinc-300">
      <section>
        <h2 className="mb-1 text-base font-semibold text-zinc-100">How this screen works</h2>
        <p>
          The terminal shows up to four panels at once, all about the share you choose. Three things
          to know:
        </p>
        <ol className="mt-2 list-decimal space-y-2 pl-5">
          <li>
            <b className="text-zinc-100">Choose a share</b> in the <Pill>Share</Pill> box at the
            top. Type a company name (&ldquo;nabil&rdquo;, &ldquo;hydro&rdquo;) or a symbol and pick
            it from the list. Every panel switches to it. Clicking a share inside a panel does the
            same.
          </li>
          <li>
            <b className="text-zinc-100">Choose what to look at</b> with the buttons under the top
            bar. Each one fills the panels with the tools for one question.
          </li>
          <li>
            <b className="text-zinc-100">Change one panel</b> with the menu in its title bar. The
            pin button keeps that panel on its share while the others move on, which is handy for
            comparing two shares.
          </li>
        </ol>
      </section>

      <section>
        <h2 className="mb-1 text-base font-semibold text-zinc-100">A simple daily routine</h2>
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            {view("market")} Is the market healthy? In <i>Breadth</i>, more shares rising than
            falling and most shares above their 50-day average is a good backdrop. In{" "}
            <i>Most active</i>, see what moved.
          </li>
          <li>
            Click a share that interests you, then {view("share")}. Look at the chart&rsquo;s trend,
            the company facts, whether big buyers are collecting it (<i>Broker flows</i>) and its
            latest news.
          </li>
          <li>{view("value")} Is it cheap or expensive next to similar companies in its sector?</li>
          <li>
            Before you buy, open the{" "}
            {symbol ? (
              <Link
                href={`/stocks/${encodeURIComponent(symbol)}`}
                className="text-amber-300 underline underline-offset-2"
              >
                trade ticket for {symbol}
              </Link>
            ) : (
              "trade ticket"
            )}
            . It gives the system&rsquo;s buy price, stop loss, target and how many shares fit your
            risk.
          </li>
          <li>
            {view("warnings")} Before buying anything that has jumped, check it is not a pump. A
            share that ran up fast on heavy volume fell 20% or more within a month about 1 time in
            4. Buying into such runs lost money on average, so the rule is: don&rsquo;t chase.
          </li>
          <li>{view("money")} Check your open trades and any alerts.</li>
        </ol>
      </section>

      <section className="text-xs text-zinc-400">
        <h2 className="mb-1 text-sm font-semibold text-zinc-200">Good to know</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <span className="text-emerald-400">Green</span> means up,{" "}
            <span className="text-rose-400">red</span> means down.
          </li>
          <li>Prices are end of day (after the market closes), not live.</li>
          <li>
            Nothing here tells you to buy. The panels show facts; the trade ticket holds the
            system&rsquo;s plan and its measured odds.
          </li>
          <li>
            Fast way, once you know the codes: type a share and a code in the command box, e.g.{" "}
            <Pill>NABIL GP</Pill> for NABIL&rsquo;s chart. The <i>All tools</i> panel (HELP) lists
            every code.
          </li>
        </ul>
      </section>
    </div>
  );
}

function Pill({ children }: { children: ReactNode }) {
  return (
    <span className="rounded border border-zinc-700 bg-zinc-900 px-1 font-mono text-xs text-zinc-100">
      {children}
    </span>
  );
}
