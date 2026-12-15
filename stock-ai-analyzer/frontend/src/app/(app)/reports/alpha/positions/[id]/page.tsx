import type { Metadata } from "next";

import { AlphaPositionView } from "@/features/reports/alpha-position";

type Props = { params: Promise<{ id: string }> };

export const metadata: Metadata = { title: "Alpha position" };

export default async function AlphaPositionPage({ params }: Props) {
  const { id } = await params;
  return <AlphaPositionView id={id} />;
}
