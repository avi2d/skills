import { providerOf, type Candidate, type DispatchMap, type QuotaAccount } from "./schemas";

type Room = { readonly model: string; readonly effort?: string; readonly account: string; readonly percentLeft: number };
type Skip = { readonly model: string; readonly reason: string };
export type Pick = { readonly picked: Room | null; readonly skipped: readonly Skip[] };

const roomFor = (
  map: DispatchMap,
  quota: readonly QuotaAccount[],
  candidate: Candidate,
  now: number,
): { readonly account: string; readonly percentLeft: number } | string => {
  const binding = map.accounts[providerOf(candidate.model)];
  if (binding === undefined) return `no account for provider "${providerOf(candidate.model)}"`;
  const reading = quota.find(({ provider, id }) => provider === binding.subquo && (binding.account === undefined || id === binding.account));
  const wanted = binding.account === undefined ? binding.subquo : `${binding.subquo}/${binding.account}`;
  if (reading === undefined) return `subquo has no account ${wanted}`;
  const account = `${reading.provider}/${reading.id}`;
  const { status, validUntil, windows = [] } = reading.observation;
  if (status !== "fresh") return `${account} is ${status}`;
  if (validUntil != null && Date.parse(validUntil) <= now) return `${account} reading expired at ${validUntil}`;
  const counted = windows.flatMap((window) =>
    window.percentLeft !== null && (window.scope === "all" || window.scope === candidate.scope) ? [window.percentLeft] : []);
  if (counted.length === 0) return `${account} reports no window for this model`;
  return { account, percentLeft: Math.min(...counted) };
};

export const pickFrom = (map: DispatchMap, quota: readonly QuotaAccount[], list: readonly Candidate[], now: number): Pick => {
  const skipped: Skip[] = [];
  for (const candidate of list) {
    const room = roomFor(map, quota, candidate, now);
    if (typeof room === "string") {
      skipped.push({ model: candidate.model, reason: room });
      continue;
    }
    const floor = Math.max(map.quota.floorPercent, candidate.floor ?? 0);
    if (room.percentLeft < floor) {
      skipped.push({ model: candidate.model, reason: `${room.account} has ${room.percentLeft}% left, below ${floor}%` });
      continue;
    }
    const effort = candidate.effort === undefined ? {} : { effort: candidate.effort };
    return { picked: { model: candidate.model, ...effort, ...room }, skipped };
  }
  return { picked: null, skipped };
};
