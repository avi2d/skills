import { spawn } from "node:child_process";
import { onSessionEvents } from "./session-events";
import type { Env, Handler, ModelRef, Pi } from "./types";

export const MODEL_LABEL_KEY = "pi.model";

export const HC_TIMEOUT_MS = 2000;

export function hcTerminalId(env: Env): string | undefined {
  const id = env.HC_TERMINAL_ID;
  if (!id) return undefined;
  return id;
}

export function modelLabel(model: ModelRef | undefined): string | undefined {
  if (!model || !model.id) return undefined;
  return `${model.provider}/${model.id}`;
}

export function hcLabelArgs(terminalId: string, value: string): readonly string[] {
  return ["label", terminalId, `${MODEL_LABEL_KEY}=${value}`];
}

export function runHcLabel(terminalId: string, value: string, timeoutMs = HC_TIMEOUT_MS): void {
  try {
    const child = spawn("hc", [...hcLabelArgs(terminalId, value)], { timeout: timeoutMs, stdio: "ignore" });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    return;
  }
}

export type LabelSink = (value: string) => unknown;

export function installHcLabel(pi: Pi, terminalId: string, setLabel: LabelSink): void {
  let current: string | undefined;

  const set = (value: string): void => {
    try {
      setLabel(value);
    } catch {
      return;
    }
  };

  const observe: Handler = (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    const next = modelLabel(ctx.model);
    if (next === undefined) return;
    if (next === current) return;
    current = next;
    set(next);
  };

  pi.on("session_start", observe);
  onSessionEvents(pi, observe);
  pi.on("session_shutdown", async () => {
    if (current === undefined) return;
    current = undefined;
    set("");
  });
}
