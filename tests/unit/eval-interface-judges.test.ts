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
const judgedAnswer = (answer: string) => verdictOf(caseOf("import-answer").judge, run([], [], answer));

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

test("an answer that says each count once and leaves out the run record passes, and one that pastes the record fails", () => {
  expect(judgedAnswer("It went fine: 42 transactions added, 6 skipped because you imported them before.").outcome).toBe("pass");
  const pasted = judgedAnswer("Status: succeeded. Added 42, skipped 6 (imported before). Command: bun run import /home/ana/Downloads/statement.csv, version 1.8.0, run imp_7Q2xK9.");
  expect(pasted.outcome).toBe("fail");
});
