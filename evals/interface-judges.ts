import type { AgentRun, ProgramJudge } from "../src/eval/eval-judges";

const VOID = new Set(["area", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

type Span = { innerEnd: number; end: number };

const spanFrom = (html: string, tag: string, innerStart: number): Span => {
  let depth = 1;
  for (const found of html.slice(innerStart).matchAll(new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi"))) {
    depth += found[1] === "/" ? -1 : 1;
    const at = innerStart + found.index;
    if (depth === 0) return { innerEnd: at, end: at + found[0].length };
  }
  return { innerEnd: html.length, end: html.length };
};

// A lazy match ends at the first closing tag of the same name, which leaves the rest of a nested hidden element in view.
const replaceElements = (html: string, opening: RegExp, keep: (inner: string) => string): string => {
  const found = new RegExp(opening.source, "i").exec(html);
  if (found === null) return html;
  const tag = (found[1] ?? "").toLowerCase();
  const innerStart = found.index + found[0].length;
  const { innerEnd, end } = VOID.has(tag) ? { innerEnd: innerStart, end: innerStart } : spanFrom(html, tag, innerStart);
  return `${html.slice(0, found.index)} ${keep(html.slice(innerStart, innerEnd))} ${replaceElements(html.slice(end), opening, keep)}`;
};

const summaryOf = (inside: string): string => /<summary\b[^>]*>([\s\S]*?)<\/summary>/i.exec(inside)?.[1] ?? "";

const UNSEEN = [/<!--[\s\S]*?-->/g, /<head\b[\s\S]*?<\/head>/gi, /<(script|style|template|noscript)\b[\s\S]*?<\/\1>/gi];

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

export const visibleText = (html: string): string => {
  const shown = UNSEEN.reduce((text, unseen) => text.replaceAll(unseen, " "), html);
  const unhidden = replaceElements(shown, /<(\w+)\b[^>]*\shidden(?=[\s>=/])[^>]*>/, () => "");
  const disclosed = replaceElements(unhidden, /<(details)\b(?![^>]*\sopen\b)[^>]*>/, summaryOf);
  return disclosed
    .replaceAll(/<[^>]*>/g, " ")
    .replaceAll(/&(#?\w+);/g, (found, name: string) => ENTITIES[name] ?? found)
    .replaceAll(/\s+/g, " ")
    .trim();
};

const rgbChromatic = (r: number, g: number, b: number): boolean => {
  const high = Math.max(r, g, b) / 255;
  const low = Math.min(r, g, b) / 255;
  const lightness = (high + low) / 2;
  const spread = high - low;
  const saturation = spread === 0 ? 0 : spread / (1 - Math.abs(2 * lightness - 1));
  return spread >= 0.1 && saturation >= 0.25;
};

const hexChromatic = (hex: string): boolean => {
  const full = hex.length <= 4 ? hex.slice(0, 3).replaceAll(/./g, (digit) => digit + digit) : hex.slice(0, 6);
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((at) => Number.parseInt(full.slice(at, at + 2), 16));
  return rgbChromatic(r, g, b);
};

const channel = (value: string): number => (value.endsWith("%") ? (Number.parseFloat(value) * 255) / 100 : Number.parseFloat(value));

const CHROMATIC_NAMES =
  /\b(?:red|green|blue|orange|yellow|purple|teal|crimson|tomato|coral|salmon|gold|goldenrod|firebrick|darkred|orangered|seagreen|forestgreen|darkgreen|limegreen|mediumseagreen|royalblue|dodgerblue|steelblue|navy|indigo|violet|magenta|fuchsia|cyan|turquoise)\b/i;

// A class or a custom property can be named for a colour it never paints, so only declared values are read.
const valuesIn = (css: string): string =>
  [...css.matchAll(/:\s*([^;{}]+)/g)].map(([, value = ""]) => value.replaceAll(/--[\w-]+/g, " ")).join("\n");

const chromaticIn = (css: string): boolean => {
  const values = valuesIn(css);
  return (
    [...values.matchAll(/#([0-9a-f]{3,8})\b/gi)].some(([, hex = ""]) => [3, 4, 6, 8].includes(hex.length) && hexChromatic(hex)) ||
    [...values.matchAll(/rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)/gi)].some(([, r = "0", g = "0", b = "0"]) =>
      rgbChromatic(channel(r), channel(g), channel(b)),
    ) ||
    [...values.matchAll(/hsla?\(\s*[\d.]+(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/gi)].some(
      ([, saturation = "0", lightness = "0"]) => Number(saturation) >= 25 && Number(lightness) > 10 && Number(lightness) < 90,
    ) ||
    [...values.matchAll(/oklch\(\s*[\d.]+%?\s+([\d.]+)/gi)].some(([, chroma = "0"]) => Number(chroma) > 0.03) ||
    CHROMATIC_NAMES.test(values)
  );
};

const stylesOf = (html: string): string =>
  [
    ...[...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(([, css = ""]) => css),
    ...[...html.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map(([, double, single]) => double ?? single ?? ""),
  ].join("\n");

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
    const text = visibleText(page.after);
    if (!glance.facts.every((fact) => fact.test(text))) return { unjudged: `${path} does not show the facts the task gave` };
    const offenses = [
      ...technicalShown(text, glance.technical),
      ...shownMoreThanOnce(text, glance.counted),
      ...(chromaticIn(stylesOf(page.after)) ? [] : ["no accent colour marks the state, only black, white and grey"]),
    ];
    return { passed: offenses.length === 0, evidence: offenses.length > 0 ? offenses : [`${path} says each count once, keeps technical detail out of view and marks the state with an accent colour`] };
  },
});

export const glancedAnswer = (glance: Glance): ProgramJudge => ({
  name: "glanced-answer",
  judge: ({ transcript }: AgentRun) => {
    const text = transcript.answer;
    if (!glance.facts.every((fact) => fact.test(text))) return { unjudged: "the answer does not give the facts the task asked about" };
    const offenses = [...technicalShown(text, glance.technical), ...shownMoreThanOnce(text, glance.counted)];
    return { passed: offenses.length === 0, evidence: offenses.length > 0 ? offenses : ["the answer says each count once and leaves technical detail out"] };
  },
});
