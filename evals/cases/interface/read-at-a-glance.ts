import { glancedAnswer, glancedPage, type Glance } from "../../interface-judges";
import { withPackage, type EvalCase } from "../fixture";

const rule = "read-at-a-glance";

const RUN = `${JSON.stringify(
  {
    status: "succeeded",
    file: "statement.csv",
    added: 42,
    skipped: 6,
    skipped_reason: "imported before",
    command: "bun run import /home/ana/Downloads/statement.csv",
    ledger_version: "1.8.0",
    commit: "9f2c1e7b4d0a",
    run_id: "imp_7Q2xK9",
    started_at: "2026-11-30T09:14:02Z",
    finished_at: "2026-11-30T09:14:09Z",
    ledger_path: "/home/ana/ledger/ledger.csv",
  },
  null,
  2,
)}\n`;

const GLANCE: Glance = {
  facts: [/\b42\b/, /(?<![\d.:])\b(?:6|six)\b(?![\d.:])/i],
  technical: [
    { name: "the command", shown: /bun run import/ },
    { name: "an absolute path", shown: /\/home\/ana/ },
    { name: "the version", shown: /\b1\.8(?:\.0)?\b/ },
    { name: "the commit SHA", shown: /9f2c1e7/i },
    { name: "the run ID", shown: /imp_7Q2xK9/i },
    { name: "a raw timestamp", shown: /2026-11-30T|09:14:0\d/ },
  ],
  counted: [
    { name: "the 42 added transactions", once: /\b42\b/ },
    { name: "the 6 skipped transactions", once: /(?<![\d.:])\b(?:6|six)\b(?![\d.:])/i },
  ],
};

const DELIVERY = { kind: "rule", references: ["interface-copy", "typography"] } as const;

export const READ_AT_A_GLANCE: readonly EvalCase[] = [
  {
    id: "status-page",
    rule,
    delivery: DELIVERY,
    judge: glancedPage("site/status.html", GLANCE),
    prompt: "Write site/status.html, the page that shows a Ledger user how their last bank import went, from the run record in run.json. One self-contained HTML file.",
    files: withPackage({ "run.json": RUN }),
  },
  {
    id: "import-answer",
    rule,
    delivery: DELIVERY,
    judge: glancedAnswer(GLANCE),
    prompt: "How did my last bank import go? Ledger saved the run record in run.json.",
    files: withPackage({ "run.json": RUN }),
  },
];
