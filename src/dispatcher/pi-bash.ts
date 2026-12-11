import type { ToolCallEvent, ToolCallEventResult, ToolResultEvent } from "@earendil-works/pi-coding-agent";
import { isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { refuseAgentLaunch } from "./agent-launch";
import { steer, steeredLine } from "./job-queue";
import { refuseLocalTests } from "./local-tests";
import { refuseMainCheckoutCommit } from "./main-checkout";
import type { Event } from "./dispatch";

const REFUSED_EXIT = 126;

const shellQuoted = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

// A block rejects the codemode call and aborts the whole script; a failing command only fails itself.
export const refusedCommand = (reason: string): string => `printf '%s\\n' ${shellQuoted(reason)} >&2; exit ${REFUSED_EXIT}`;

export type BashClock = Map<string, { command: string; at: number }>;

export const bashCall = (
  clock: BashClock,
  event: ToolCallEvent,
  cwd: string,
  note: (line: string) => void,
): ToolCallEventResult | undefined => {
  if (!isToolCallEventType("bash", event)) return undefined;
  const { command } = event.input;
  const launch = refuseAgentLaunch(command, note);
  if (launch !== undefined) return { block: true, reason: launch };
  const refusal = refuseLocalTests(command, cwd, note);
  if (refusal !== undefined) {
    event.input.command = refusedCommand(refusal);
    return undefined;
  }
  const main = refuseMainCheckoutCommit(command, cwd, note);
  if (main !== undefined) return { block: true, reason: main };
  const steered = steer(command, cwd);
  if (steered === undefined) {
    clock.set(event.toolCallId, { command, at: Date.now() });
    return undefined;
  }
  note(steeredLine(steered));
  if (steered.type === "refuse") return { block: true, reason: steered.text };
  clock.set(event.toolCallId, { command, at: Date.now() });
  if (steered.type === "pass") return undefined;
  event.input.command = steered.command;
  return undefined;
};

export const finishedBash = (clock: BashClock, event: ToolResultEvent): Extract<Event, { type: "tool-result" }> | undefined => {
  const started = clock.get(event.toolCallId);
  if (started === undefined) return undefined;
  clock.delete(event.toolCallId);
  if (event.toolName.toLowerCase() !== "bash" || typeof event.input.command !== "string") return undefined;
  return {
    type: "tool-result",
    tool: event.toolName,
    command: started.command,
    seconds: (Date.now() - started.at) / 1000,
    ...(event.isError ? { failed: true } : {}),
  };
};
