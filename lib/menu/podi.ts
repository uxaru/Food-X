/**
 * The three podis every campaign carries, always as its last three items:
 * Idli podi 250g, Sambar podi 250g and Rasam podi 250g.
 *
 * Matched by name rather than id because the dish catalogue is edited by hand
 * and has drifted ("Idli" vs "Idly", "250g" vs "250gm"). The 100g packs are
 * deliberately not matched: they stay wherever the admin put them.
 */
const PINNED: readonly RegExp[] = [
  /^idl[iy]\s*podi\b.*\b250\s*g/i,
  /^sambar\s*podi\b.*\b250\s*g/i,
  /^rasam\s*podi\b.*\b250\s*g/i,
];

/** 0–2 for a pinned podi (its place among the last three), -1 otherwise. */
export function podiRank(name: string | null | undefined): number {
  if (!name) return -1;
  const n = name.trim();
  return PINNED.findIndex((re) => re.test(n));
}

/**
 * Moves the pinned podis to the end, in their fixed order. Everything else
 * keeps the order it came in.
 */
export function orderPodisLast<T>(items: readonly T[], nameOf: (item: T) => string | null | undefined): T[] {
  const rest: T[] = [];
  const podis: { item: T; rank: number }[] = [];
  for (const item of items) {
    const rank = podiRank(nameOf(item));
    if (rank < 0) rest.push(item);
    else podis.push({ item, rank });
  }
  podis.sort((a, b) => a.rank - b.rank);
  return [...rest, ...podis.map((p) => p.item)];
}

/**
 * The dishes a new campaign starts with: one per pinned podi, taken from the
 * catalogue in pinned order. A podi missing from the catalogue is skipped.
 */
export function defaultPodiDishes<T>(dishes: readonly T[], nameOf: (dish: T) => string | null | undefined): T[] {
  return PINNED.map((_, rank) => dishes.find((d) => podiRank(nameOf(d)) === rank)).filter(
    (d): d is T => d !== undefined,
  );
}
