import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdirSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export function drain(dir: string, receive: (message: string) => void): void {
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".report")) continue;
    const path = join(dir, name);
    receive(readFileSync(path, "utf8"));
    unlinkSync(path);
  }
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && Object.hasOwn(value, key) ? Reflect.get(value, key) : undefined;
}

function trackNotification(record: unknown, quiet: Set<string>): void {
  const address = field(record, "address");
  if (typeof address === "string" && field(record, "notify") === false) quiet.add(address);
}

function childNote(line: string, quiet: Set<string>): string | undefined {
  const packet: unknown = JSON.parse(line);
  const snapshot = field(packet, "terminals");
  if (Array.isArray(snapshot)) for (const record of snapshot) trackNotification(record, quiet);
  const event = field(packet, "params");
  const child = field(event, "terminal");
  const type = field(event, "type");
  const data = field(event, "data");
  if (typeof child !== "string") return undefined;
  if (type === "created") trackNotification(data, quiet);
  if (quiet.has(child)) {
    if (type === "finished") quiet.delete(child);
    return undefined;
  }
  return lifecycleNote(child, type, data);
}

function lifecycleNote(child: string, type: unknown, data: unknown): string | undefined {
  if (type === "finished") {
    const reason = field(data, "reason");
    const code = field(data, "exit_code");
    return `Child ${child} finished: ${typeof reason === "string" ? reason : "unknown reason"}${typeof code === "number" ? ` (exit ${code})` : ""}.`;
  }
  if (type === "lost" || type === "restarted") return `Child ${child}: ${type}. Inspect with hc read ${child}.`;
  if (type !== "status") return undefined;
  const status = field(data, "status");
  const state = field(status, "state");
  if (state !== "blocked" && state !== "error") return undefined;
  const message = field(status, "msg");
  return `Child ${child}: ${state}.${typeof message === "string" ? ` ${message}` : ""} Inspect with hc read ${child}.`;
}

function followChildren(id: string, receive: (note: string) => void, warn: (error: string) => void) {
  const child = spawn("hc", ["events", "--children-of", id], { stdio: ["ignore", "pipe", "ignore"] });
  const reader = createInterface({ input: child.stdout });
  const quiet = new Set<string>();
  reader.on("line", (line) => {
    try {
      const note = childNote(line, quiet);
      if (note) receive(note);
    } catch (error) {
      warn(String(error));
    }
  });
  child.on("error", (error) => warn(error.message));
  child.on("close", () => { if (!child.killed) warn("Child status stream closed. Reload pi to reconnect."); });
  return () => { reader.close(); child.kill(); };
}

export default function inbox(pi: ExtensionAPI): void {
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopEvents: (() => void) | undefined;
  pi.on("session_start", async (_event, ctx) => {
    const id = process.env.HC_TERMINAL_ID;
    if (ctx.mode !== "tui" || !id || !/^t[0-9a-z]+$/.test(id)) return;
    const dir = join(process.env.XDG_STATE_HOME || join(homedir(), ".local/state"), "pi-inbox", id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const receive = (content: string) => pi.sendMessage({ customType: "agent-report", display: true, content }, { deliverAs: "followUp", triggerTurn: true });
    const poll = () => {
      try {
        drain(dir, receive);
      } catch (error) {
        ctx.ui.notify(String(error), "error");
      }
    };
    stopEvents = followChildren(id, receive, (error) => ctx.ui.notify(error, "error"));
    timer = setInterval(poll, 500);
    const label = await pi.exec("hc", ["label", id, "pi.inbox=1"], { timeout: 5000 });
    if (label.code !== 0) ctx.ui.notify(`Cannot mark inbox: ${label.stderr}`, "error");
  });
  pi.on("session_shutdown", () => { clearInterval(timer); stopEvents?.(); });
}
