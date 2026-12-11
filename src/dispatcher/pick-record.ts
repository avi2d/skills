export const RECORD_FRESH_MS = 24 * 60 * 60 * 1000;

export const recordPath = (brief: string): string => `${brief}.pick.json`;

export type PickRecord = { readonly model: string; readonly effort: string; readonly time: number };

export const recordJson = (record: PickRecord): string => JSON.stringify(record);

export const parseRecord = (text: string): PickRecord | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const { model, effort, time } = parsed as { readonly model?: unknown; readonly effort?: unknown; readonly time?: unknown };
  if (typeof model !== "string" || typeof effort !== "string" || typeof time !== "number") return undefined;
  return { model, effort, time };
};

export const recordMatches = (record: PickRecord, model: string, effort: string, now: number): boolean =>
  record.model === model && record.effort === effort && record.time <= now && now - record.time <= RECORD_FRESH_MS;
