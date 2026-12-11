import { readFileSync } from "node:fs";
import { parseRecord, recordMatches, recordPath } from "./pick-record";
import { program, simpleCommands } from "./shell-commands";
import { quoted } from "./shell-words";

export const AGENT_LAUNCH_LINE = "agent-launch: refused a direct agent launch";

const REFUSAL =
  "Start agents only through the dispatch-agents skill. The skill runs model-pick pick for each task against the quota that is left, and starts the agent from its step 4 with the picked model and effort. A launch the skill did not record is refused.";

// Every skill brief lives under this path.
const BRIEF_DIR = "/tmp/dispatch-agents/";

// A brief is one Linear issue's snapshot, so its name is the issue identifier.
const ISSUE = /^[A-Za-z0-9]+-[0-9]+\.md$/;



const HC_VALUE_OPTIONS = new Set(["--name", "--cwd", "--on", "--label", "--parent", "--timeout", "--env"]);

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

const remoteOf = (words: readonly string[]): readonly string[] => {
  let at = 2;
  for (;;) {
    const word = words[at];
    if (word === undefined) return [];
    if (word === "--") return words.slice(at + 1);
    if (word === "-" || !word.startsWith("-")) {
      if (ASSIGNMENT.test(word)) {
        at += 1;
        continue;
      }
      return words.slice(at);
    }
    const name = word.split("=")[0] ?? "";
    at += word.includes("=") || !HC_VALUE_OPTIONS.has(name) ? 1 : 2;
  }
};

const PI_VALUE_OPTIONS = new Set(["--model", "--thinking", "--cwd", "--list-models"]);

const piRuns = (args: readonly string[]): boolean => {
  if (args.includes("--list-models")) return false;
  let at = 0;
  for (;;) {
    const word = args[at];
    if (word === undefined) return false;
    if (word === "--") return at + 1 < args.length;
    if (word === "-" || !word.startsWith("-")) return true;
    const name = word.split("=")[0] ?? "";
    if (name === "--help" || name === "-h" || name === "--version") {
      at += 1;
      continue;
    }
    at += word.includes("=") || !PI_VALUE_OPTIONS.has(name) ? 1 : 2;
  }
};

const argvOf = (words: readonly string[]): readonly string[] | undefined => {
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at] ?? "";
    const value = word === "--argv" ? words[at + 1] : word.startsWith("--argv=") ? word.slice("--argv=".length) : undefined;
    if (value === undefined) continue;
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed) && parsed.every((entry): entry is string => typeof entry === "string")) return parsed;
    } catch {
      // No JSON argv follows, so no agent starts through it.
    }
    return undefined;
  }
  return undefined;
};

const valued = (words: readonly string[], flag: string): string[] => {
  const out: string[] = [];
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at] ?? "";
    if (word === flag) {
      const value = words[at + 1];
      if (value !== undefined) {
        out.push(value);
        at += 1;
      }
    } else if (word.startsWith(flag + "=")) out.push(word.slice(flag.length + 1));
  }
  return out;
};

const briefsOf = (words: readonly string[]): string[] =>
  words.filter((word) => word.startsWith("@" + BRIEF_DIR)).map((word) => word.slice(1));

// A lone & backgrounds; && joins and &> or >& redirect, so those pass through.
const runsBackground = (command: string): boolean => {
  const inside = quoted(command);
  for (let at = 0; at < command.length; at += 1) {
    if (command.charAt(at) !== "&" || inside[at] === true) continue;
    const before = command.charAt(at - 1);
    const after = command.charAt(at + 1);
    if (before === "&" || after === "&" || before === ">" || after === ">") continue;
    return true;
  }
  return false;
};

const piTail = (args: readonly string[]): readonly string[] | undefined => {
  const [first = "", ...rest] = args;
  return program(first) === "pi" && piRuns(rest) ? args : undefined;
};

const argvAgent = (words: readonly string[]): readonly string[] | undefined => {
  const argv = argvOf(words);
  return argv === undefined || argv.length === 0 ? undefined : piTail(argv);
};

const agentsOf = (words: readonly string[], background: boolean): readonly string[] | undefined => {
  const [head = "", next = ""] = words;
  if (head === "hc" && (next === "run" || next === "exec")) return piTail(remoteOf(words));
  if (head === "herdr-app" && next === "do" && (words[2] === "tab.new" || words[2] === "space.new")) return argvAgent(words);
  return head === "pi" && background && piRuns(words.slice(1)) ? words : undefined;
};

type Io = { readonly readFile?: (path: string) => string | undefined; readonly now?: number };

const readRecord = (path: string): string | undefined => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
};

const granted = (
  brief: string,
  models: readonly string[],
  efforts: readonly string[],
  read: (path: string) => string | undefined,
  now: number,
): boolean => {
  if (models.length === 0 || efforts.length === 0) return false;
  if (!ISSUE.test(brief.slice(BRIEF_DIR.length))) return false;
  const record = parseRecord(read(recordPath(brief)) ?? "");
  if (record === undefined) return false;
  return models.every((model) => efforts.every((effort) => recordMatches(record, model, effort, now)));
};

export function refuseAgentLaunch(command: string, note?: (line: string) => void, io?: Io): string | undefined {
  const background = runsBackground(command);
  const read = io?.readFile ?? readRecord;
  const now = io?.now ?? Date.now();
  for (const words of simpleCommands(command)) {
    const agent = agentsOf(words, background);
    if (agent === undefined) continue;
    const briefs = briefsOf(agent);
    if (briefs.length > 0 && briefs.every((brief) => granted(brief, valued(agent, "--model"), valued(agent, "--thinking"), read, now))) continue;
    note?.(AGENT_LAUNCH_LINE);
    return REFUSAL;
  }
  return undefined;
}
