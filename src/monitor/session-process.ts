import { spawn } from "node:child_process";
import { processStamp } from "../dispatcher/process-stamp";

const forwarded = ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"] as const;
type Exit = { code: number; signal: null } | { code: null; signal: NodeJS.Signals };

export function startSession(command: string, args: readonly string[], launchDir: string): {
  started: Promise<boolean>;
  finished: Promise<Exit | null>;
  stamp: () => string | null;
  release: () => void;
} {
  const executable = command.includes("\0") ? null : Bun.which(command);
  if (executable === null) throw new Error("Session command is not executable.");
  // The first hook can run before spawn returns to the launcher.
  const child = spawn("/bin/sh", ["-c", 'IFS= read -r ready <&3 && [ "$ready" = go ] && exec "$@" 3<&-', "skills", executable, ...args], {
    stdio: ["inherit", "inherit", "inherit", "pipe"],
    env: { ...process.env, SKILLS_LAUNCH_DIR: launchDir },
  });
  const gate = child.stdio[3];
  gate?.on("error", () => {});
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
    stamp: () => processStamp(child.pid),
    release: () => {
      if (gate && "end" in gate && !gate.writableEnded) gate.end("go\n");
    },
    finished: finished.promise.finally(() => {
      gate?.destroy();
      for (const [signal, handler] of handlers) process.off(signal, handler);
    }),
  };
}

export function exitAsChild(exit: Exit): void {
  if (exit.signal === null) process.exitCode = exit.code;
  else process.kill(process.pid, exit.signal);
}
