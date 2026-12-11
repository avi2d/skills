import { readFileSync, statSync } from "node:fs";
import { program } from "./shell-commands";

export const SHELLS = new Set(["sh", "bash", "dash", "zsh"]);

const LARGEST_SCRIPT = 1_000_000;

const SHELL_VALUE_FLAGS = new Set(["-o", "+o", "-O", "+O", "--rcfile", "--init-file"]);

export type ScriptTarget = { path: string; byShell: boolean };

function shellOperand(words: readonly string[]): string | undefined {
  for (let at = 1; at < words.length; at += 1) {
    const word = words[at] ?? "";
    if (word === "--") return words[at + 1];
    if (SHELL_VALUE_FLAGS.has(word)) at += 1;
    else if (!word.startsWith("-") && !word.startsWith("+")) return word;
  }
  return undefined;
}

export function scriptTarget(words: readonly string[], bare: readonly string[], sourced: boolean): ScriptTarget | undefined {
  if (SHELLS.has(words[0] ?? "")) {
    const path = shellOperand(words);
    return path === undefined ? undefined : { path, byShell: true };
  }
  const head = bare[0] ?? "";
  if (head === "") return undefined;
  if (sourced) return { path: head, byShell: true };
  return head.includes("/") ? { path: head, byShell: false } : undefined;
}

function shebangShell(text: string): boolean | undefined {
  if (!text.startsWith("#!")) return undefined;
  const [first = "", ...rest] = text.slice(2, text.indexOf("\n") === -1 ? undefined : text.indexOf("\n")).trim().split(/\s+/);
  const interpreter = program(first) === "env" ? rest.find((word) => !word.startsWith("-")) ?? "" : program(first);
  return SHELLS.has(interpreter);
}

export function readText(path: string): string | undefined {
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > LARGEST_SCRIPT) return undefined;
    const text = readFileSync(path, "utf8");
    return text.includes("\0") ? undefined : text;
  } catch {
    return undefined;
  }
}

export function shellScriptText(path: string, byShell: boolean): string | undefined {
  const text = readText(path);
  if (text === undefined) return undefined;
  if (byShell) return text;
  return shebangShell(text) === false ? undefined : text;
}
