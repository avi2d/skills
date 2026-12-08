import { spawn } from "node:child_process";

const forwarded = ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"] as const;
type Exit = { code: number; signal: null } | { code: null; signal: NodeJS.Signals };

export function startSession(command: string, args: readonly string[], launchDir: string): {
  started: Promise<boolean>;
  finished: Promise<Exit | null>;
} {
  const child = spawn(command, args, {
    stdio: "inherit",
    env: { ...process.env, SKILLS_LAUNCH_DIR: launchDir },
  });
  const handlers = forwarded.map((signal) => [signal, () => { child.kill(signal); }] as const);
  const started = new Promise<boolean>((resolve) => {
    child.once("spawn", () => resolve(true));
    child.once("error", () => resolve(false));
  });
  const finished = new Promise<Exit | null>((resolve) => {
    child.once("error", () => resolve(null));
    child.once("exit", (code, signal) => resolve(code !== null ? { code, signal: null } : signal === null ? null : { code: null, signal }));
  }).finally(() => {
    for (const [signal, handler] of handlers) process.off(signal, handler);
  });
  for (const [signal, handler] of handlers) process.on(signal, handler);
  return { started, finished };
}

export function exitAsChild(exit: Exit): void {
  if (exit.signal === null) process.exitCode = exit.code;
  else process.kill(process.pid, exit.signal);
}
