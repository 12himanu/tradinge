import type { Metadata } from "next";
import Link from "next/link";

import { AlphaView } from "@/features/alpha/alpha-view";

export const metadata: Metadata = { title: "Alpha portfolio" };

export default function AlphaPage() {
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Alpha portfolio</h1>
        <p className="mt-1 max-w-3xl text-muted-foreground">
          Ten different shares chosen by the quant model, each held for a 3-month term and checked
          every week. A share leaves when it hits a stop, stops being liquid, falls out of favour
          with the model, or ends its term no longer a top pick; the best-ranked share waiting takes
          its place. Here is what came in, what went out, and why.
        </p>
        <Link href="/reports/alpha" className="mt-2 inline-block text-sm underline">
          Charts for every pick since it was added &rarr;
        </Link>
      </div>
      <AlphaView />
    </div>
  );
}
