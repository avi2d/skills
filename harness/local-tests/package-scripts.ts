import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { flagDir, skipFlags } from "./shell-commands";

export const PACKAGES = new Set(["npm", "pnpm", "yarn", "bun"]);

const BUN_COMMANDS = new Set("add audit build bump create deploy init install link login logout migrate outdated patch pm publish remove run test uninstall unlink update upgrade whoami why info x i a r rm un v view".split(" "));

export function scriptCall(words: readonly string[]): { name: string | undefined; rest: readonly string[] } {
  const tool = words[0] ?? "";
  if (!PACKAGES.has(tool)) return { name: undefined, rest: [] };
  const at = skipFlags(words, 1);
  const next = words[at] ?? "";
  if (next === "run" || next === "run-script") {
    const nameAt = skipFlags(words, at + 1);
    return { name: words[nameAt], rest: words.slice(nameAt + 1) };
  }
  if (tool !== "bun" && (next === "test" || next === "t")) return { name: "test", rest: words.slice(at + 1) };
  if (tool === "yarn" && next === "workspace") return scriptCall(["yarn", ...words.slice(skipFlags(words, at + 2))]);
  if (tool === "pnpm" || tool === "yarn" || (tool === "bun" && !BUN_COMMANDS.has(next))) return { name: next === "" ? undefined : next, rest: words.slice(at + 1) };
  return { name: undefined, rest: [] };
}

export function commandDir(words: readonly string[], cwd: string): string {
  const dash = words.indexOf("--");
  const scoped = dash === -1 ? words.slice(1) : words.slice(1, dash);
  return flagDir(scoped, cwd, words[0] ?? "", true);
}

export function packageDir(words: readonly string[], cwd: string): string {
  const here = commandDir(words, cwd);
  let at = here;
  for (;;) {
    if (existsSync(join(at, "package.json"))) return at;
    const parent = dirname(at);
    if (parent === at) return here;
    at = parent;
  }
}

export function scriptsAt(cwd: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
    if (typeof parsed !== "object" || parsed === null || !("scripts" in parsed)) return {};
    const scripts = parsed.scripts;
    return typeof scripts === "object" && scripts !== null && !Array.isArray(scripts) ? Object.fromEntries(Object.entries(scripts)) : {};
  } catch {
    return {};
  }
}

const shellWord = (word: string): string => (/^[\w./:=@%+,~-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);

// A package manager appends the words it passes on to the script's text, so they reach only its last command.
// Before `--`, a word to npm may be its own option's value, so only the words after `--` surely reach the script.
export function withArgs(tool: string, script: string, rest: readonly string[]): string {
  const dash = rest.indexOf("--");
  const passed = tool === "npm" ? (dash === -1 ? [] : rest.slice(dash + 1)) : rest[0] === "--" ? rest.slice(1) : rest;
  return passed.length === 0 ? script : `${script} ${passed.map(shellWord).join(" ")}`;
}
