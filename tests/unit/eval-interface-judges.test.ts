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
