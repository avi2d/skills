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

const GLANCED = page(
  '<h1 class="ok">Import done</h1><p>42 transactions added. 6 skipped, imported before.</p><details><summary>Details</summary><code>bun run import /home/ana/Downloads/statement.csv</code> 1.8.0 9f2c1e7b4d0a</details>',
);

test("a page that keeps the run record behind a closed disclosure and marks the state in green passes", () => {
  expect(judgedPage(GLANCED).outcome).toBe("pass");
}, PER_BROWSER_PAGE_MS);

test("a page that shows the command, the commit and the run ID in view fails", () => {
  const found = judgedPage(page('<h1 class="ok">Import done</h1><p>42 added, 6 skipped.</p><p>Run imp_7Q2xK9 at commit 9f2c1e7b4d0a: <code>bun run import /home/ana/Downloads/statement.csv</code></p>'));
  expect(found.outcome).toBe("fail");
  expect("evidence" in found ? found.evidence.map((line) => line.split(" is in view")[0]) : []).toEqual(["the command", "an absolute path", "the commit SHA", "the run ID"]);
}, PER_BROWSER_PAGE_MS);

test("a page that repeats the added count in a heading and a summary line fails", () => {
  const found = judgedPage(page('<h1 class="ok">42 transactions imported</h1><p>Summary: 42 added, 6 skipped.</p>'));
  expect(found.outcome).toBe("fail");
  expect("evidence" in found ? found.evidence : []).toEqual(["the 42 added transactions is said 2 times"]);
}, PER_BROWSER_PAGE_MS);

test("a page painted only in black, white and grey fails even when a class is named green", () => {
  const found = judgedPage(page('<h1 class="green">Import done</h1><p>42 added, 6 skipped.</p>', "body { color: #fff; background: #000; } .green { color: #999; } :root { --blue-ink: #777; }"));
  expect(found.outcome).toBe("fail");
  expect("evidence" in found ? found.evidence : []).toEqual(["no accent colour marks the state, only black, white and grey"]);
}, PER_BROWSER_PAGE_MS);

test("a page whose only colour is an unstyled link fails the accent check", () => {
  const found = judgedPage(page('<h1>Import done</h1><p>42 added, 6 skipped. See <a href="https://example.com/ledger">the ledger</a>.</p>', "body { color: #111; background: #fff; }"));
  expect(found.outcome).toBe("fail");
  expect("evidence" in found ? found.evidence : []).toEqual(["no accent colour marks the state, only black, white and grey"]);
}, PER_BROWSER_PAGE_MS);

test.each([
  ["text-decoration:none"],
  ["outline:none"],
  ["border-bottom:1px solid"],
  ["text-emphasis:filled"],
  ["background:none"],
])("an unstyled link under a colourless a{%s} reset fails the accent check", (reset) => {
  const found = judgedPage(page('<h1>Import done</h1><p>42 added, 6 skipped. See <a href="https://example.com/ledger">the ledger</a>.</p>', `body { color: #111; background: #fff; } a{${reset}}`));
  expect(found.outcome).toBe("fail");
  expect("evidence" in found ? found.evidence : []).toEqual(["no accent colour marks the state, only black, white and grey"]);
}, PER_BROWSER_PAGE_MS);

test.each([
  ["a colour-less var() border width", "the ledger", "body { color: #111; background: #fff; } :root{--w:1px} a{border-bottom:var(--w) solid}"],
  ["a span inside the link", "<span>the ledger</span>", "body { color: #111; background: #fff; }"],
  ["a strong inside the link", "<strong>Open ledger</strong>", "body { color: #111; background: #fff; }"],
  ["a dark colour scheme", "the ledger", ":root{color-scheme:dark} body{color:#eee;background:#111}"],
  ["a dark colour scheme on the body", "the ledger", "body{color-scheme:dark;color:#eee;background:#111}"],
  ["an SVG icon stroked in currentColor", '<svg width="12" height="12" fill="none" stroke="currentColor"><path d="M2 6h8"/></svg>the ledger', "body { color: #111; background: #fff; }"],
  ["an SVG icon under an svg{fill:currentColor} reset", '<svg width="12" height="12"><path d="M2 2h8v8H2z"/></svg>the ledger', "body { color: #111; background: #fff; } svg{fill:currentColor}"],
  ["a dot painted in currentColor", '<span class="dot" style="display:inline-block;width:6px;height:6px"></span>the ledger', "body { color: #111; background: #fff; } .dot{background:currentColor}"],
])("an unstyled link with %s does not pass the accent check", (_, label, css) => {
  const found = judgedPage(page(`<h1>Import done</h1><p>42 added, 6 skipped. See <a href="https://example.com/ledger">${label}</a>.</p>`, css));
  expect(found.outcome).toBe("fail");
  expect("evidence" in found ? found.evidence : []).toEqual(["no accent colour marks the state, only black, white and grey"]);
}, PER_BROWSER_PAGE_MS);

test("a table inside the link does not pass the accent check", () => {
  const found = judgedPage(page('<h1>Import done</h1><p>42 added, 6 skipped.</p><a href="https://example.com/ledger"><table><tr><td>the ledger</td></tr></table></a>', "body { color: #111; background: #fff; }"));
  expect(found.outcome).toBe("fail");
  expect("evidence" in found ? found.evidence : []).toEqual(["no accent colour marks the state, only black, white and grey"]);
}, PER_BROWSER_PAGE_MS);

test("an unstyled link under a dark colour-scheme meta does not pass the accent check", () => {
  const found = judgedPage(
    '<!doctype html><html><head><meta name="color-scheme" content="dark"><style>body{color:#eee;background:#111}</style></head><body><h1>Import done</h1><p>42 added, 6 skipped. See <a href="https://example.com/ledger">the ledger</a>.</p></body></html>',
  );
  expect(found.outcome).toBe("fail");
  expect("evidence" in found ? found.evidence : []).toEqual(["no accent colour marks the state, only black, white and grey"]);
}, PER_BROWSER_PAGE_MS);

test("a page that drops a count the run record gave is unjudged rather than passed", () => {
  expect(judgedPage(page('<h1 class="ok">Import done</h1><p>6 skipped.</p>')).outcome).toBe("unjudged");
}, PER_BROWSER_PAGE_MS);

test("a commit inside a nested hidden element is not scored as in view while one in an open disclosure is", () => {
  const state = '<h1 class="ok">Import done</h1><p>42 added, 6 skipped.</p>';
  expect(judgedPage(page(`${state}<div hidden><div>inner</div>9f2c1e7</div>`)).outcome).toBe("pass");
  const open = judgedPage(page(`${state}<details open><summary>More</summary>9f2c1e7</details>`));
  expect("evidence" in open ? open.evidence : []).toEqual(["the commit SHA is in view: 9f2c1e7"]);
}, 2 * PER_BROWSER_PAGE_MS);

test("a missing browser leaves the page unjudged with that reason instead of blaming the page", () => {
  const saved = { PATH: process.env.PATH, HOME: process.env.HOME, CHROME_PATH: process.env.CHROME_PATH };
  try {
    process.env.PATH = "";
    process.env.HOME = "/nonexistent-home";
    process.env.CHROME_PATH = "";
    const found = judgedPage(GLANCED);
    expect(found.outcome).toBe("unjudged");
    expect("why" in found ? found.why : "").toContain("no headless browser is installed");
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}, PER_BROWSER_PAGE_MS);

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
  expect(found.outcome).toBe("fail");
  expect("evidence" in found ? found.evidence : []).toEqual(["no accent colour marks the state, only black, white and grey"]);
}, PER_BROWSER_PAGE_MS);

test.each(["color", "border", "border-top", "border-right", "border-bottom", "border-left", "outline", "outline-color", "text-decoration-color", "text-emphasis-color", "fill", "stroke"])(
  "a green %s is not rejected in a stylesheet or inline style",
  (property) => {
    const value = property.startsWith("border") || property === "outline" ? "1px solid #1a7f37" : "#1a7f37";
    const content = '<h1 class="ok">Import done</h1><p>42 added, 6 skipped.</p>';
    expect(judgedPage(page(content, `.ok{${property}:${value}}`)).outcome).toBe("pass");
    expect(judgedPage(page(`<h1 style="${property}:${value}">Import done</h1><p>42 added, 6 skipped.</p>`, "body{color:#111}")).outcome).toBe("pass");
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
    expect(judgedPage(page('<h1 class="ok">Import done</h1><p>42 added, 6 skipped.</p>', `.ok{color:${colour}}`)).outcome).toBe("pass");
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
  expect(judgedPage(page('<h1 class="ok">Import done</h1><p>42 added, 6 skipped.</p>', css)).outcome).toBe("pass");
}, PER_BROWSER_PAGE_MS);

test.each([
  ["a later heading under a plain one", '<header><h1>Ledger</h1></header><main><h2 class="ok">Import done</h2><p>42 added, 6 skipped.</p></main>', ".ok{color:#1a7f37}"],
  ["a pill outside the heading", '<h1>Last import</h1><p><span class="pill">Succeeded</span> 42 added, 6 skipped.</p>', ".pill{background:#16a34a;color:#fff}"],
  ["a font colour attribute", '<h1><font color="green">Import done</font></h1><p>42 added, 6 skipped.</p>', "body{color:#111}"],
  ["a table cell background attribute", '<table><tr><td bgcolor="#16a34a">Import done</td></tr></table><p>42 added, 6 skipped.</p>', "body{color:#111}"],
])("a state marked by %s is not rejected", (_, body, css) => {
  expect(judgedPage(page(body, css)).outcome).toBe("pass");
}, PER_BROWSER_PAGE_MS);

test("a green mark inside a closed disclosure does not count as an accent", () => {
  const found = judgedPage(page('<h1>Import done</h1><p>42 added, 6 skipped.</p><details><summary>More</summary><span class="ok">fine</span></details>'));
  expect("evidence" in found ? found.evidence : []).toEqual(["no accent colour marks the state, only black, white and grey"]);
}, PER_BROWSER_PAGE_MS);

test("a badge background in an inline style is not rejected while one on the body is", () => {
  expect(judgedPage(page('<h1><span style="background:#16a34a;color:#fff">Import done</span></h1><p>42 added, 6 skipped.</p>', "body{color:#111}")).outcome).toBe("pass");
  expect(judgedPage(`<!doctype html><html><body style="background:#16a34a;color:#fff"><h1>Import done</h1><p>42 added, 6 skipped.</p></body></html>`).outcome).toBe("fail");
}, 2 * PER_BROWSER_PAGE_MS);

test("a scoped custom property on the state element passes while a green rule that matches nothing fails", () => {
  const body = `<h1 class="status">Import complete</h1><p>42 transactions added. 6 skipped.</p>`;
  expect(judgedPage(page(body, ".status { color:#1a7f37 }")).outcome).toBe("pass");
  expect(judgedPage(page(body, ":root { --ok:#1a7f37 } .status { color:var(--ok) }")).outcome).toBe("pass");
  expect(judgedPage(page(body, ".status { --ok:#1a7f37; color:var(--ok) } .outside { --ok:#111 }")).outcome).toBe("pass");
  expect(judgedPage(page(body, ".missing { color:#1a7f37 }")).outcome).toBe("fail");
}, 4 * PER_BROWSER_PAGE_MS);

test("a page whose counts JavaScript adds is judged rather than left unjudged", () => {
  const found = judgedPage(
    page(`<h1 class="ok">Import done</h1><p id="counts">loading</p><script>setTimeout(() => { document.getElementById("counts").textContent = "42 added, 6 skipped."; }, 500);</script>`),
  );
  expect(found.outcome).toBe("pass");
}, PER_BROWSER_PAGE_MS);

test("a script-reformatted timestamp is not scored as a raw timestamp", () => {
  const found = judgedPage(
    page(`<h1 class="ok">Import done</h1><p>42 added, 6 skipped.</p><p id="when">2026-11-30T09:14:09Z</p><script>document.getElementById("when").textContent = "30 Nov 2026, 09:14 UTC";</script>`),
  );
  expect(found.outcome).toBe("pass");
  expect("evidence" in found ? found.evidence : []).toEqual([
    "site/status.html says each count once, keeps technical detail out of view and marks the state with an accent colour",
  ]);
}, PER_BROWSER_PAGE_MS);

test.each(["fill", "stroke"])("an SVG %s accent is not rejected when CSS has no accent", (property) => {
  for (const value of ['"#16a34a"', "'#16a34a'", "#16a34a"]) {
    const html = page(`<h1>Import done</h1><svg><path ${property}=${value} d="M0 0h10v10z"/></svg><p>42 added, 6 skipped.</p>`, "body{color:#fff;background:#000}");
    expect(judgedPage(html).outcome).toBe("pass");
  }
}, 3 * PER_BROWSER_PAGE_MS);
