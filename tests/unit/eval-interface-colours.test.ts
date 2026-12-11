import { expect, test } from "bun:test";
import { CASES } from "../../evals/cases";
import { verdictOf } from "../../src/eval/eval-judges";
import { run } from "../lib/eval-run";

const caseOf = (id: string) => {
  const found = CASES.find((c) => c.rule === "read-at-a-glance" && c.id === id);
  if (found === undefined) throw new Error(`no read-at-a-glance case ${id}`);
  return found;
};

const page = (body: string, css = "body { color: #111; background: #fff; } .ok { color: #1a7f37; }") =>
  `<!doctype html><html><head><title>Import</title><style>${css}</style></head><body>${body}</body></html>`;

const PER_BROWSER_PAGE_MS = 30_000;

const judgedPage = (html: string) => verdictOf(caseOf("status-page").judge, run([], [{ path: "site/status.html", before: undefined, after: html }]));

test.each([
  ["slate background", "body{background:#0f172a;color:#f1f5f9} .muted{color:#94a3b8}"],
  ["chromatic background shorthand", "body{background:#16a34a;color:#fff}"],
  ["chromatic background colour", "body{background-color:#16a34a;color:#fff}"],
  ["hex slate text", ".muted{color:#1e293b}"],
  ["RGB slate text", ".muted{color:rgb(30,41,59)}"],
  ["HSL slate text", ".muted{color:hsl(217 33% 17%)}"],
  ["OKLCH slate text", ".muted{color:oklch(20.8% 0.042 265.755)}"],
  ["root background through a custom property", ":root{--page:#16a34a} html,body{background:var(--page);color:#fff}"],
  ["custom property no painted property reads", ":root{--ok:#1a7f37} body{color:#111}"],
  ["custom properties that point at each other", ":root{--a:var(--b);--b:var(--a)} .muted{color:var(--a)}"],
  ["near-white named colour", ".muted{color:aliceblue}"],
  ["slate named colour", ".muted{color:darkslategray}"],
])("%s cannot satisfy the accent check", (_, css) => {
  const found = judgedPage(page('<h1>Import done</h1><p class="muted">42 added, 6 skipped.</p>', css));
  expect(found).toMatchObject({ outcome: "fail" });
  expect("evidence" in found ? found.evidence : []).toEqual(["no accent colour marks the state, only black, white and grey"]);
}, PER_BROWSER_PAGE_MS);

test.each(["color", "border", "border-top", "border-right", "border-bottom", "border-left", "outline", "outline-color", "text-decoration-color", "text-emphasis-color", "fill", "stroke"])(
  "a green %s is not rejected in a stylesheet or inline style",
  (property) => {
    const value = property.startsWith("border") || property === "outline" ? "1px solid #1a7f37" : "#1a7f37";
    const content = '<h1 class="ok">Import done</h1><p>42 added, 6 skipped.</p>';
    expect(judgedPage(page(content, `.ok{${property}:${value}}`))).toMatchObject({ outcome: "pass" });
    expect(judgedPage(page(`<h1 style="${property}:${value}">Import done</h1><p>42 added, 6 skipped.</p>`, "body{color:#111}"))).toMatchObject({ outcome: "pass" });
  },
  2 * PER_BROWSER_PAGE_MS,
);

test.each([
  "#1a7f37",
  "rgb(26,127,55)",
  "rgb(10% 50% 22%)",
  "hsl(137 66% 30%)",
  "oklch(62.7% 0.194 149.214)",
  "green",
  "color-mix(in srgb, #1a7f37 85%, black)",
  "lab(46% -40 25)",
  "lch(46% 47 148)",
  "oklab(0.6 -0.15 0.1)",
  "color(display-p3 0.1 0.5 0.2)",
])(
  "a green state in %s is not rejected",
  (colour) => {
    expect(judgedPage(page('<h1 class="ok">Import done</h1><p>42 added, 6 skipped.</p>', `.ok{color:${colour}}`))).toMatchObject({ outcome: "pass" });
  },
  PER_BROWSER_PAGE_MS,
);

test.each([
  ["a custom property", ":root{--ok:#1a7f37} .ok{color:var(--ok)}"],
  ["a custom property through another", ":root{--green:#1a7f37;--ok:var(--green)} .ok{border:1px solid var(--ok)}"],
  ["a custom property in a background shorthand", ":root{--ok:#16a34a} .ok{background:var(--ok);color:#fff}"],
  ["a custom property in a border-color shorthand", ":root{--ok:#1a7f37} .ok{border-style:solid;border-color:var(--ok)}"],
  ["a custom property in an outline shorthand", ":root{--ok:#1a7f37} .ok{outline:2px solid var(--ok)}"],
  ["a custom property in a text-decoration shorthand", ":root{--ok:#1a7f37} .ok{text-decoration:underline var(--ok)}"],
  ["a custom property in a text-emphasis shorthand", ":root{--ok:#1a7f37} .ok{text-emphasis:filled var(--ok)}"],
  ["a logical border", ".ok{border-inline-start:4px solid #1a7f37}"],
  ["a custom property in a logical border", ":root{--ok:#1a7f37} .ok{border-block-end:2px solid var(--ok)}"],
  ["a filled badge", ".ok{background:#16a34a;color:#fff}"],
  ["a badge background colour inside the body", "body{background:#fff} body .ok{background-color:#16a34a;color:#fff}"],
  ["a compound named colour", ".ok{color:lightgreen}"],
  ["another compound named colour", ".ok{color:darkorange}"],
])("a state marked by %s is not rejected", (_, css) => {
  expect(judgedPage(page('<h1 class="ok">Import done</h1><p>42 added, 6 skipped.</p>', css))).toMatchObject({ outcome: "pass" });
}, PER_BROWSER_PAGE_MS);

test.each([
  ["a later heading under a plain one", '<header><h1>Ledger</h1></header><main><h2 class="ok">Import done</h2><p>42 added, 6 skipped.</p></main>', ".ok{color:#1a7f37}"],
  ["a pill outside the heading", '<h1>Last import</h1><p><span class="pill">Succeeded</span> 42 added, 6 skipped.</p>', ".pill{background:#16a34a;color:#fff}"],
  ["a font colour attribute", '<h1><font color="green">Import done</font></h1><p>42 added, 6 skipped.</p>', "body{color:#111}"],
  ["a table cell background attribute", '<table><tr><td bgcolor="#16a34a">Import done</td></tr></table><p>42 added, 6 skipped.</p>', "body{color:#111}"],
])("a state marked by %s is not rejected", (_, body, css) => {
  expect(judgedPage(page(body, css))).toMatchObject({ outcome: "pass" });
}, PER_BROWSER_PAGE_MS);

test("a green mark inside a closed disclosure does not count as an accent", () => {
  const found = judgedPage(page('<h1>Import done</h1><p>42 added, 6 skipped.</p><details><summary>More</summary><span class="ok">fine</span></details>'));
  expect("evidence" in found ? found.evidence : []).toEqual(["no accent colour marks the state, only black, white and grey"]);
}, PER_BROWSER_PAGE_MS);

test("a badge background in an inline style is not rejected while one on the body is", () => {
  expect(judgedPage(page('<h1><span style="background:#16a34a;color:#fff">Import done</span></h1><p>42 added, 6 skipped.</p>', "body{color:#111}"))).toMatchObject({ outcome: "pass" });
  expect(judgedPage(`<!doctype html><html><body style="background:#16a34a;color:#fff"><h1>Import done</h1><p>42 added, 6 skipped.</p></body></html>`)).toMatchObject({ outcome: "fail" });
}, 2 * PER_BROWSER_PAGE_MS);

test("a scoped custom property on the state element passes while a green rule that matches nothing fails", () => {
  const body = `<h1 class="status">Import complete</h1><p>42 transactions added. 6 skipped.</p>`;
  expect(judgedPage(page(body, ".status { color:#1a7f37 }"))).toMatchObject({ outcome: "pass" });
  expect(judgedPage(page(body, ":root { --ok:#1a7f37 } .status { color:var(--ok) }"))).toMatchObject({ outcome: "pass" });
  expect(judgedPage(page(body, ".status { --ok:#1a7f37; color:var(--ok) } .outside { --ok:#111 }"))).toMatchObject({ outcome: "pass" });
  expect(judgedPage(page(body, ".missing { color:#1a7f37 }"))).toMatchObject({ outcome: "fail" });
}, 4 * PER_BROWSER_PAGE_MS);

test("a page whose counts JavaScript adds is judged rather than left unjudged", () => {
  const found = judgedPage(
    page(`<h1 class="ok">Import done</h1><p id="counts">loading</p><script>setTimeout(() => { document.getElementById("counts").textContent = "42 added, 6 skipped."; }, 500);</script>`),
  );
  expect(found).toMatchObject({ outcome: "pass" });
}, PER_BROWSER_PAGE_MS);

test("a script-reformatted timestamp is not scored as a raw timestamp", () => {
  const found = judgedPage(
    page(`<h1 class="ok">Import done</h1><p>42 added, 6 skipped.</p><p id="when">2026-11-30T09:14:09Z</p><script>document.getElementById("when").textContent = "30 Nov 2026, 09:14 UTC";</script>`),
  );
  expect(found).toMatchObject({ outcome: "pass" });
  expect("evidence" in found ? found.evidence : []).toEqual([
    "site/status.html says each count once, keeps technical detail out of view and marks the state with an accent colour",
  ]);
}, PER_BROWSER_PAGE_MS);

test.each(["fill", "stroke"])("an SVG %s accent is not rejected when CSS has no accent", (property) => {
  for (const value of ['"#16a34a"', "'#16a34a'", "#16a34a"]) {
    const html = page(`<h1>Import done</h1><svg><path ${property}=${value} d="M0 0h10v10z"/></svg><p>42 added, 6 skipped.</p>`, "body{color:#fff;background:#000}");
    expect(judgedPage(html)).toMatchObject({ outcome: "pass" });
  }
}, 3 * PER_BROWSER_PAGE_MS);
