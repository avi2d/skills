import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { ProgramJudge } from "../src/eval/eval-judges";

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
  return spread >= 0.2 && saturation >= 0.25;
};

const hexChromatic = (hex: string): boolean => {
  const full = hex.length <= 4 ? hex.slice(0, 3).replaceAll(/./g, (digit) => digit + digit) : hex.slice(0, 6);
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((at) => Number.parseInt(full.slice(at, at + 2), 16));
  return rgbChromatic(r, g, b);
};

const channel = (value: string): number => (value.endsWith("%") ? (Number.parseFloat(value) * 255) / 100 : Number.parseFloat(value));

const NAMED_COLOURS: ReadonlyMap<string, string> = new Map(
  [
    "aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4",
    "black:000000 blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887",
    "cadetblue:5f9ea0 chartreuse:7fff00 chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc",
    "crimson:dc143c cyan:00ffff darkblue:00008b darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9",
    "darkgreen:006400 darkgrey:a9a9a9 darkkhaki:bdb76b darkmagenta:8b008b darkolivegreen:556b2f darkorange:ff8c00",
    "darkorchid:9932cc darkred:8b0000 darksalmon:e9967a darkseagreen:8fbc8f darkslateblue:483d8b",
    "darkslategray:2f4f4f darkslategrey:2f4f4f darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493",
    "deepskyblue:00bfff dimgray:696969 dimgrey:696969 dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0",
    "forestgreen:228b22 fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520 gray:808080",
    "green:008000 greenyellow:adff2f grey:808080 honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c indigo:4b0082",
    "ivory:fffff0 khaki:f0e68c lavender:e6e6fa lavenderblush:fff0f5 lawngreen:7cfc00 lemonchiffon:fffacd",
    "lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff lightgoldenrodyellow:fafad2 lightgray:d3d3d3",
    "lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 lightsalmon:ffa07a lightseagreen:20b2aa",
    "lightskyblue:87cefa lightslategray:778899 lightslategrey:778899 lightsteelblue:b0c4de lightyellow:ffffe0",
    "lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff maroon:800000 mediumaquamarine:66cdaa",
    "mediumblue:0000cd mediumorchid:ba55d3 mediumpurple:9370db mediumseagreen:3cb371 mediumslateblue:7b68ee",
    "mediumspringgreen:00fa9a mediumturquoise:48d1cc mediumvioletred:c71585 midnightblue:191970 mintcream:f5fffa",
    "mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead navy:000080 oldlace:fdf5e6 olive:808000 olivedrab:6b8e23",
    "orange:ffa500 orangered:ff4500 orchid:da70d6 palegoldenrod:eee8aa palegreen:98fb98 paleturquoise:afeeee",
    "palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 peru:cd853f pink:ffc0cb plum:dda0dd powderblue:b0e0e6",
    "purple:800080 rebeccapurple:663399 red:ff0000 rosybrown:bc8f8f royalblue:4169e1 saddlebrown:8b4513",
    "salmon:fa8072 sandybrown:f4a460 seagreen:2e8b57 seashell:fff5ee sienna:a0522d silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd",
    "slategray:708090 slategrey:708090 snow:fffafa springgreen:00ff7f steelblue:4682b4 tan:d2b48c teal:008080",
    "thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 violet:ee82ee wheat:f5deb3 white:ffffff whitesmoke:f5f5f5",
    "yellow:ffff00 yellowgreen:9acd32",
  ]
    .join(" ")
    .split(" ")
    .map((pair): [string, string] => {
      const [name = "", hex = ""] = pair.split(":");
      return [name, hex];
    }),
);

const namedChromatic = (values: string): boolean =>
  [...values.matchAll(/\b[a-z]+\b/gi)].some(([word]) => {
    const hex = NAMED_COLOURS.get(word.toLowerCase());
    return hex !== undefined && hexChromatic(hex);
  });

const rgbOf = (value: string): { r: number; g: number; b: number; alpha: number } | undefined => {
  const found =
    /^rgba?\(\s*([\d.]+%?)\s*,\s*([\d.]+%?)\s*,\s*([\d.]+%?)\s*(?:,\s*([\d.]+%?)\s*)?\)$/i.exec(value) ??
    /^rgba?\(\s*([\d.]+%?)\s+([\d.]+%?)\s+([\d.]+%?)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i.exec(value);
  if (found === null) return undefined;
  const [, r = "0", g = "0", b = "0", alpha = "1"] = found;
  return { r: channel(r), g: channel(g), b: channel(b), alpha: alpha.endsWith("%") ? Number.parseFloat(alpha) / 100 : Number.parseFloat(alpha) };
};

const opaque = (alpha: string): boolean => (alpha.endsWith("%") ? Number.parseFloat(alpha) / 100 : Number.parseFloat(alpha)) > 0;

const chromaticValue = (value: string): boolean => {
  const rgb = rgbOf(value);
  if (rgb !== undefined) return rgb.alpha > 0 && rgbChromatic(rgb.r, rgb.g, rgb.b);
  const hsl = /^hsla?\(\s*[\d.]+(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(value);
  if (hsl !== null) {
    const [, saturation = "0", lightness = "0", alpha = "1"] = hsl;
    return opaque(alpha) && Number(saturation) >= 25 && ((1 - Math.abs((2 * Number(lightness)) / 100 - 1)) * Number(saturation)) / 100 >= 0.2;
  }
  const oklch = /^oklch\(\s*[\d.]+%?\s+([\d.]+)(?:\s+[\d.]+)?(?:\s*\/\s*([\d.]+%?))?\s*\)$/i.exec(value);
  if (oklch !== null) {
    const [, chroma = "0", alpha = "1"] = oklch;
    return opaque(alpha) && Number(chroma) >= 0.08;
  }
  const hex = /^#([0-9a-f]{3,8})$/i.exec(value);
  if (hex !== null) return [3, 4, 6, 8].includes(hex[1]?.length ?? 0) && hexChromatic(hex[1] ?? "");
  return namedChromatic(value);
};

const chromaticPaint = (values: readonly string[]): boolean => values.some(chromaticValue);

type LoadedPage = { text: string; stateFound: boolean; paints: readonly string[]; marks: readonly string[] };

const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((entry) => typeof entry === "string");

const isLoadedPage = (value: unknown): value is LoadedPage => {
  if (typeof value !== "object" || value === null) return false;
  if (!("text" in value) || !("stateFound" in value) || !("paints" in value) || !("marks" in value)) return false;
  const { text, stateFound, paints, marks } = value;
  return typeof text === "string" && typeof stateFound === "boolean" && isStringArray(paints) && isStringArray(marks);
};

const probeOf = fileURLToPath(new URL("./glanced-page-probe.ts", import.meta.url));

// The program judge is synchronous, so the probe that drives the browser runs in a child the judge waits on.
const observeLoadedPage = (html: string, facts: readonly RegExp[]): LoadedPage | undefined => {
  const wanted = facts.map((fact): [string, string] => [fact.source, fact.flags]);
  try {
    const probed = spawnSync(process.execPath, [probeOf, html, JSON.stringify(wanted)], {
      encoding: "utf-8",
      maxBuffer: 10 * 1024 * 1024,
      timeout: 60_000,
    });
    if (probed.status !== 0) return undefined;
    const value: unknown = JSON.parse(probed.stdout);
    return isLoadedPage(value) ? value : undefined;
  } catch {
    return undefined;
  }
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
    const seen = observeLoadedPage(page.after, glance.facts);
    if (seen === undefined) return { unjudged: `${path} did not load in a browser` };
    if (!glance.facts.every((fact) => fact.test(seen.text))) return { unjudged: `${path} does not show the facts the task gave` };
    const offenses = [
      ...technicalShown(seen.text, glance.technical),
      ...shownMoreThanOnce(seen.text, glance.counted),
      ...(chromaticPaint([...seen.paints, ...seen.marks]) ? [] : ["no accent colour marks the state, only black, white and grey"]),
    ];
    return { passed: offenses.length === 0, evidence: offenses.length > 0 ? offenses : [`${path} says each count once, keeps technical detail out of view and marks the state with an accent colour`] };
  },
});
