// A Rule stays where it first went: moving one changes every message after it, and a provider caches the request by its prefix.
export function placeRules(placed: Map<string, number>, inForce: ReadonlySet<string>, length: number): ReadonlyMap<number, readonly string[]> {
  const opening = placed.size === 0;
  for (const rule of inForce) {
    const at = placed.get(rule);
    if (at === undefined) placed.set(rule, opening ? 0 : length);
    else if (at > length) placed.set(rule, length);
  }
  const groups = new Map<number, string[]>();
  for (const rule of inForce) {
    const at = placed.get(rule) ?? length;
    groups.set(at, [...(groups.get(at) ?? []), rule]);
  }
  return groups;
}

export function woven<M>(history: readonly M[], inserted: ReadonlyMap<number, readonly M[]>): M[] {
  return [...history.flatMap((message, at) => [...(inserted.get(at) ?? []), message]), ...(inserted.get(history.length) ?? [])];
}
