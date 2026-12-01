import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { ProgramJudge } from "../src/eval/eval-judges";

type Srgba = readonly [number, number, number, number];

const accent = ([r, g, b, alpha]: Srgba): boolean => {
  const high = Math.max(r, g, b) / 255;
  const low = Math.min(r, g, b) / 255;
  const lightness = (high + low) / 2;
  const spread = high - low;
  const saturation = spread === 0 ? 0 : spread / (1 - Math.abs(2 * lightness - 1));
  return alpha > 0 && spread >= 0.2 && saturation >= 0.25;
};

type LoadedPage = { text: string; paints: readonly Srgba[] };

const isSrgba = (value: unknown): value is Srgba => Array.isArray(value) && value.length === 4 && value.every((channel) => typeof channel === "number");

const isLoadedPage = (value: unknown): value is LoadedPage => {
  if (typeof value !== "object" || value === null) return false;
  if (!("text" in value) || !("paints" in value)) return false;
  const { text, paints } = value;
  return typeof text === "string" && Array.isArray(paints) && paints.every(isSrgba);
};

const probeError = (value: unknown): string | undefined =>
  typeof value === "object" && value !== null && "error" in value && typeof value.error === "string" ? value.error : undefined;

const parsed = (stdout: string): unknown => {
  try {
    return JSON.parse(stdout);
  } catch {
    return undefined;
  }
};

const probeOf = fileURLToPath(new URL("./glanced-page-probe.ts", import.meta.url));

type Observed = { seen: LoadedPage } | { failure: string };

// The program judge is synchronous, so the probe that drives the browser runs in a child the judge waits on.
const observeLoadedPage = (html: string, facts: readonly RegExp[]): Observed => {
  const wanted = facts.map((fact): [string, string] => [fact.source, fact.flags]);
  const probed = spawnSync(process.execPath, [probeOf, html, JSON.stringify(wanted)], {
    encoding: "utf-8",
    maxBuffer: 10 * 1024 * 1024,
    timeout: 60_000,
  });
  const value = parsed(probed.stdout);
  if (isLoadedPage(value)) return { seen: value };
  const reason =
    probeError(value) ??
    probed.error?.message ??
    (probed.signal === null ? undefined : `the probe was killed by ${probed.signal}`) ??
    probed.stderr.trim().split("\n").at(-1) ??
    "";
  return { failure: reason === "" ? `the probe exited with status ${probed.status ?? "unknown"} and printed no page` : reason };
};

type Detail = { name: string; shown: RegExp };

type Count = { name: string; once: RegExp };

export type Glance = { facts: readonly RegExp[]; technical: readonly Detail[]; counted: readonly Count[] };

const shownMoreThanOnce = (text: string, counted: readonly Count[]): string[] =>
  counted.flatMap(({ name, once }) => {
    const times = text.match(new RegExp(once.source, `${once.flags.replace("g", "")}g`))?.length ?? 0;
    return times > 1 ? [`${name} is said ${times} times`] : [];
  });

const technicalShown = (text: string, technical: readonly Detail[]): string[] =>
  technical.flatMap(({ name, shown }) => (shown.test(text) ? [`${name} is in view: ${shown.exec(text)?.[0] ?? ""}`] : []));

export const glancedPage = (path: string, glance: Glance): ProgramJudge => ({
  name: "glanced-page",
  judge: ({ changes }) => {
    const page = changes.find((change) => change.path === path);
    if (page === undefined) return { unjudged: `${path} was not written` };
    const observed = observeLoadedPage(page.after, glance.facts);
    if ("failure" in observed) return { unjudged: `the browser probe could not judge ${path}: ${observed.failure}` };
    const { text, paints: authorPaints } = observed.seen;
    if (!glance.facts.every((fact) => fact.test(text))) return { unjudged: `${path} does not show the facts the task gave` };
    const offenses = [
      ...technicalShown(text, glance.technical),
      ...shownMoreThanOnce(text, glance.counted),
      ...(authorPaints.some(accent) ? [] : ["no accent colour marks the state, only black, white and grey"]),
    ];
    return { passed: offenses.length === 0, evidence: offenses.length > 0 ? offenses : [`${path} says each count once, keeps technical detail out of view and marks the state with an accent colour`] };
  },
});
