/**
 * Squarified treemap layout (Bruls, Huizing & van Wijk, 2000) for the `IMAP` heatmap (P8-06).
 *
 * Pure geometry: items in, rectangles out, in the same order as given (after sorting by size).
 * Rows are laid along the shorter side and grown while doing so keeps the worst aspect ratio from
 * getting worse, which keeps the boxes close to square and so easy to read and to click.
 */

export type Rect = { x: number; y: number; w: number; h: number };

export type Placed<T> = Rect & { item: T };

export function squarify<T>(
  items: readonly T[],
  size: (item: T) => number,
  bounds: Rect,
): Placed<T>[] {
  const sized = items
    .map((item) => ({ item, value: Math.max(0, size(item)) }))
    .filter((entry) => entry.value > 0)
    .sort((a, b) => b.value - a.value);
  const total = sized.reduce((sum, entry) => sum + entry.value, 0);
  if (total <= 0 || bounds.w <= 0 || bounds.h <= 0) return [];

  // Work in area units, so a row's thickness is simply its area over the side it lies along.
  const scale = (bounds.w * bounds.h) / total;
  const areas = sized.map((entry) => ({ item: entry.item, area: entry.value * scale }));

  const out: Placed<T>[] = [];
  let free: Rect = { ...bounds };
  let row: typeof areas = [];

  const worst = (list: typeof areas, side: number): number => {
    const sum = list.reduce((s, e) => s + e.area, 0);
    let max = 0;
    for (const entry of list) {
      const ratio = Math.max(
        (side * side * entry.area) / (sum * sum),
        (sum * sum) / (side * side * entry.area),
      );
      max = Math.max(max, ratio);
    }
    return max;
  };

  const layRow = () => {
    const sum = row.reduce((s, e) => s + e.area, 0);
    const horizontal = free.w >= free.h; // the row stands along the shorter (vertical) side
    if (horizontal) {
      const width = sum / free.h;
      let y = free.y;
      for (const entry of row) {
        const h = entry.area / width;
        out.push({ x: free.x, y, w: width, h, item: entry.item });
        y += h;
      }
      free = { x: free.x + width, y: free.y, w: free.w - width, h: free.h };
    } else {
      const height = sum / free.w;
      let x = free.x;
      for (const entry of row) {
        const w = entry.area / height;
        out.push({ x, y: free.y, w, h: height, item: entry.item });
        x += w;
      }
      free = { x: free.x, y: free.y + height, w: free.w, h: free.h - height };
    }
    row = [];
  };

  for (const entry of areas) {
    const side = Math.min(free.w, free.h);
    if (row.length === 0 || worst([...row, entry], side) <= worst(row, side)) {
      row.push(entry);
    } else {
      layRow();
      row.push(entry);
    }
  }
  if (row.length > 0) layRow();

  return out;
}
