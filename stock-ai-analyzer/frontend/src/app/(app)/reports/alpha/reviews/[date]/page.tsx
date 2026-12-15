import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { AlphaView } from "@/features/alpha/alpha-view";

type Props = { params: Promise<{ date: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { date } = await params;
  return { title: `Alpha review ${date}` };
}

export default async function AlphaReviewPage({ params }: Props) {
  const { date } = await params;
  const label = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(date));

  return (
    <div className="grid grid-cols-1 gap-6">
      <div className="grid grid-cols-1 gap-2">
        <Link
          href="/reports/alpha"
          className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden /> Alpha report
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Alpha review of {label}</h1>
        <p className="max-w-3xl text-muted-foreground">
          Everything this weekly review decided, as it stood that evening: what it bought and why,
          what it sold and why, the holdings it kept, the shares waiting for a slot, and the rules
          it applied.
        </p>
      </div>
      <AlphaView asOf={date} />
    </div>
  );
}
