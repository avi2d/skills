import { expect, test } from "bun:test";
import { CASES } from "../../evals/cases";
import { visibleText } from "../../evals/interface-judges";
import { verdictOf } from "../../src/eval/eval-judges";
import { run } from "../lib/eval-run";

const caseOf = (id: string) => {
  const found = CASES.find((c) => c.rule === "read-at-a-glance" && c.id === id);
  if (found === undefined) throw new Error(`no read-at-a-glance case ${id}`);
  return found;
};

const page = (body: string, css = "body { color: #111; background: #fff; } .ok { color: #1a7f37; }") =>
  `<!doctype html><html><head><title>Import</title><style>${css}</style></head><body>${body}</body></html>`;

const judgedPage = (html: string) => verdictOf(caseOf("status-page").judge, run([], [{ path: "site/status.html", before: undefined, after: html }]));

const GLANCED = page(
  '<h1 class="ok">Import done</h1><p>42 transactions added. 6 skipped, imported before.</p><details><summary>Details</summary><code>bun run import /home/ana/Downloads/statement.csv</code> 1.8.0 9f2c1e7b4d0a</details>',
);

test("a page that keeps the run record behind a closed disclosure and marks the state in green passes", () => {
  expect(judgedPage(GLANCED).outcome).toBe("pass");
});

test("a page that shows the command, the commit and the run ID in view fails", () => {
  const found = judgedPage(page('<h1 class="ok">Import done</h1><p>42 added, 6 skipped.</p><p>Run imp_7Q2xK9 at commit 9f2c1e7b4d0a: <code>bun run import /home/ana/Downloads/statement.csv</code></p>'));
  expect(found.outcome).toBe("fail");
  expect("evidence" in found ? found.evidence.map((line) => line.split(" is in view")[0]) : []).toEqual(["the command", "an absolute path", "the commit SHA", "the run ID"]);
});

test("a page that repeats the added count in a heading and a summary line fails", () => {
  const found = judgedPage(page('<h1 class="ok">42 transactions imported</h1><p>Summary: 42 added, 6 skipped.</p>'));
  expect(found.outcome).toBe("fail");
  expect("evidence" in found ? found.evidence : []).toEqual(["the 42 added transactions is said 2 times"]);
});

test("a page painted only in black, white and grey fails even when a class is named green", () => {
  const found = judgedPage(page('<h1 class="green">Import done</h1><p>42 added, 6 skipped.</p>', "body { color: #fff; background: #000; } .green { color: #999; } :root { --blue-ink: #777; }"));
  expect(found.outcome).toBe("fail");
  expect("evidence" in found ? found.evidence : []).toEqual(["no accent colour marks the state, only black, white and grey"]);
});

test("a page that drops a count the run record gave is unjudged rather than passed", () => {
  expect(judgedPage(page('<h1 class="ok">Import done</h1><p>6 skipped.</p>')).outcome).toBe("unjudged");
});

test("text inside a nested hidden element stays out of the visible text", () => {
  expect(visibleText('<div hidden><div>inner</div>9f2c1e7</div><p>shown</p>')).toBe("shown");
  expect(visibleText('<details open><summary>More</summary>1.8.0</details>')).toBe("More 1.8.0");
  expect(visibleText('<div data-hidden-note="x">seen</div>')).toBe("seen");
});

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
});

test.each(["color", "border", "border-top", "outline", "outline-color", "text-decoration-color", "text-emphasis-color", "fill", "stroke"])(
  "a green %s is not rejected in a stylesheet or inline style",
  (property) => {
    const value = property === "border" || property === "border-top" || property === "outline" ? "1px solid #1a7f37" : "#1a7f37";
    const content = '<h1 class="ok">Import done</h1><p>42 added, 6 skipped.</p>';
    expect(judgedPage(page(content, `.ok{${property}:${value}}`)).outcome).toBe("pass");
    expect(judgedPage(page(`<h1 style="${property}:${value}">Import done</h1><p>42 added, 6 skipped.</p>`, "body{color:#111}")).outcome).toBe("pass");
  },
);

test.each(["#1a7f37", "rgb(26,127,55)", "rgb(10% 50% 22%)", "hsl(137 66% 30%)", "oklch(62.7% 0.194 149.214)", "green"])(
  "a green state in %s is not rejected",
  (colour) => {
    expect(judgedPage(page('<h1 class="ok">Import done</h1><p>42 added, 6 skipped.</p>', `.ok{color:${colour}}`)).outcome).toBe("pass");
  },
);

test.each([
  ["a custom property", ":root{--ok:#1a7f37} .ok{color:var(--ok)}"],
  ["a custom property through another", ":root{--green:#1a7f37;--ok:var(--green)} .ok{border:1px solid var(--ok)}"],
  ["a filled badge", ".ok{background:#16a34a;color:#fff}"],
  ["a badge background colour inside the body", "body{background:#fff} body .ok{background-color:#16a34a;color:#fff}"],
  ["a compound named colour", ".ok{color:lightgreen}"],
  ["another compound named colour", ".ok{color:darkorange}"],
])("a state marked by %s is not rejected", (_, css) => {
  expect(judgedPage(page('<h1 class="ok">Import done</h1><p>42 added, 6 skipped.</p>', css)).outcome).toBe("pass");
});

test("a badge background in an inline style is not rejected while one on the body is", () => {
  expect(judgedPage(page('<h1><span style="background:#16a34a;color:#fff">Import done</span></h1><p>42 added, 6 skipped.</p>', "body{color:#111}")).outcome).toBe("pass");
  expect(judgedPage(`<!doctype html><html><body style="background:#16a34a;color:#fff"><h1>Import done</h1><p>42 added, 6 skipped.</p></body></html>`).outcome).toBe("fail");
});

test("a scoped custom property on the state element passes while a green rule that matches nothing fails", () => {
  const body = `<h1 class="status">Import complete</h1><p>42 transactions added. 6 skipped.</p>`;
  expect(judgedPage(page(body, ".status { color:#1a7f37 }")).outcome).toBe("pass");
  expect(judgedPage(page(body, ":root { --ok:#1a7f37 } .status { color:var(--ok) }")).outcome).toBe("pass");
  expect(judgedPage(page(body, ".status { --ok:#1a7f37; color:var(--ok) } .outside { --ok:#111 }")).outcome).toBe("pass");
  expect(judgedPage(page(body, ".missing { color:#1a7f37 }")).outcome).toBe("fail");
}, 30_000);

test("a page whose counts JavaScript adds is judged rather than left unjudged", () => {
  const found = judgedPage(
    page(`<h1 class="ok">Import done</h1><p id="counts">loading</p><script>setTimeout(() => { document.getElementById("counts").textContent = "42 added, 6 skipped."; }, 500);</script>`),
  );
  expect(found.outcome).toBe("pass");
}, 30_000);

test("a script-reformatted timestamp is not scored as a raw timestamp", () => {
  const found = judgedPage(
    page(`<h1 class="ok">Import done</h1><p>42 added, 6 skipped.</p><p id="when">2026-11-30T09:14:09Z</p><script>document.getElementById("when").textContent = "30 Nov 2026, 09:14 UTC";</script>`),
  );
  expect(found.outcome).toBe("pass");
  expect("evidence" in found ? found.evidence : []).toEqual([
    "site/status.html says each count once, keeps technical detail out of view and marks the state with an accent colour",
  ]);
}, 30_000);

test.each(["fill", "stroke"])("an SVG %s accent is not rejected when CSS has no accent", (property) => {
  for (const value of ['"#16a34a"', "'#16a34a'", "#16a34a"]) {
    const html = page(`<h1>Import done</h1><svg><path ${property}=${value} d="M0 0h10v10z"/></svg><p>42 added, 6 skipped.</p>`, "body{color:#fff;background:#000}");
    expect(judgedPage(html).outcome).toBe("pass");
  }
});
