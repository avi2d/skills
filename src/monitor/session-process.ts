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
  const started = Promise.withResolvers<boolean>();
  child.once("spawn", () => { started.resolve(true); });
  child.once("error", () => { started.resolve(false); });
  const finished = Promise.withResolvers<Exit | null>();
  child.once("error", () => { finished.resolve(null); });
  child.once("exit", (code, signal) => {
    finished.resolve(code !== null ? { code, signal: null } : signal === null ? null : { code: null, signal });
  });
  for (const [signal, handler] of handlers) process.on(signal, handler);
  return {
    started: started.promise,
    finished: finished.promise.finally(() => {
      for (const [signal, handler] of handlers) process.off(signal, handler);
    }),
  };
}

export function exitAsChild(exit: Exit): void {
  if (exit.signal === null) process.exitCode = exit.code;
  else process.kill(process.pid, exit.signal);
}
