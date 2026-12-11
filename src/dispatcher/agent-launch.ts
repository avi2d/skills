import { program, simpleCommands } from "./shell-commands";
import { quoted } from "./shell-words";

export const AGENT_LAUNCH_LINE = "agent-launch: refused a direct agent launch";

const REFUSAL =
  "Start agents only through the dispatch-agents skill. The skill runs model-pick pick for each task against the quota that is left, writes the brief to /tmp/dispatch-agents/<task>.md, and starts the agent from its step 4. A hand-written launch skips that pick, so this call is refused.";

// Every skill brief lives under this path.
const BRIEF_PREFIX = "@/tmp/dispatch-agents/";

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

const briefed = (words: readonly string[]): boolean => words.some((word) => word.startsWith(BRIEF_PREFIX));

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

const launchesRemote = (remote: readonly string[]): boolean => {
  const [first = "", ...rest] = remote;
  return program(first) === "pi" && piRuns(rest) && !briefed(remote);
};

const launchesArgv = (words: readonly string[]): boolean => {
  const argv = argvOf(words);
  if (argv === undefined || argv.length === 0) return false;
  const [first = "", ...rest] = argv;
  return program(first) === "pi" && piRuns(rest) && ![...words, ...argv].some((word) => word.startsWith(BRIEF_PREFIX));
};

const launches = (words: readonly string[], background: boolean): boolean => {
  const [head = "", next = ""] = words;
  if (head === "hc" && (next === "run" || next === "exec")) return launchesRemote(remoteOf(words));
  if (head === "herdr-app" && next === "do" && (words[2] === "tab.new" || words[2] === "space.new")) return launchesArgv(words);
  return head === "pi" && background && piRuns(words.slice(1)) && !briefed(words);
};

export function refuseAgentLaunch(command: string, note?: (line: string) => void): string | undefined {
  const background = runsBackground(command);
  for (const words of simpleCommands(command)) {
    if (launches(words, background)) {
      note?.(AGENT_LAUNCH_LINE);
      return REFUSAL;
    }
  }
  return undefined;
}
