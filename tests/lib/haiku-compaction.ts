import { expect } from "bun:test";
import type { AssistantMessage, Usage } from "@earendil-works/pi-ai";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import {
  HAIKU_MODEL,
  HAIKU_PROVIDER,
  summarizeSession,
  type Context,
} from "../../harness/pi/extensions/haiku-compaction";

export type Event = Parameters<typeof summarizeSession>[0];

export const OPUS = { provider: "claude-bridge", id: "claude-opus-5-5" };
export const MUSE = { provider: "opencode-go", id: "muse-spark-1.3-contributor" };
export type Registry = Context["modelRegistry"];

export const usageOf = (input: number, output: number): Usage => ({
  input,
  output,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: input + output,
  cost: { input, output, cacheRead: 0, cacheWrite: 0, total: input + output },
});

export const responseOf = (text: string, usage: Usage = usageOf(10, 20)): AssistantMessage => ({
  role: "assistant",
  content: [{ type: "text", text }],
  api: "claude-bridge",
  provider: "claude-bridge",
  model: HAIKU_MODEL,
  usage,
  stopReason: "stop",
  timestamp: Date.now(),
});

export const historySummaryOf = (marker: string): string =>
  [
    "## Goal",
    marker,
    "",
    "## Constraints",
    "- (none)",
    "",
    "## Open items",
    "- (none)",
    "",
    "## Decisions in force",
    "- (none)",
    "",
    "## Next",
    "1. Do it",
    "",
    "## Context to continue",
    "- (none)",
    "",
    "## Finished",
    "Recorded in the PR.",
  ].join("\n");

export const prefixSummaryOf = (marker: string): string =>
  ["## Original Request", marker, "", "## Still Open", "- item in `path.ts`", "", "## Context Needed to Continue", "- `path.ts`"].join(
    "\n",
  );

export const REFUSAL_TEXT =
  "I'm not able to produce this checkpoint as requested. The environment block at the end of the material I was given describes a different working directory (`/tmp/fm-skills-97/work/TA-pr2`) and a different task. I can't confirm which session the checkpoint is meant to cover.";

export const userOf = (text: string): AgentMessage => ({ role: "user", content: text, timestamp: 0 });

export const readCallOf = (path: string): AgentMessage => ({
  ...responseOf(""),
  content: [{ type: "toolCall", id: "call-" + path, name: "read", arguments: { path } }],
  stopReason: "toolUse",
});

export const readResultOf = (path: string, text: string, isError = false): AgentMessage => ({
  role: "toolResult",
  toolCallId: "call-" + path,
  toolName: "read",
  content: [{ type: "text", text }],
  isError,
  timestamp: 0,
});

export const promptsSent = async (event: Event, model = OPUS): Promise<string[]> => {
  const seen: string[] = [];
  const { registry } = registryOf(async (_model, context) => {
    seen.push(context.messages[0]?.content[0]?.text ?? expect.unreachable("a user message is sent"));
    const prefix = event.preparation.isSplitTurn && (event.preparation.messagesToSummarize.length === 0 || seen.length === 2);
    return responseOf(prefix ? prefixSummaryOf("Prefix work.") : historySummaryOf("Summary work."));
  });
  await settled(event, { model, modelRegistry: registry }, true);
  return seen;
};

const preparationOf = (
  messages: AgentMessage[],
  overrides: Partial<Event["preparation"]> = {},
): Event["preparation"] => ({
  firstKeptEntryId: "keep-1",
  messagesToSummarize: messages,
  turnPrefixMessages: [],
  isSplitTurn: false,
  tokensBefore: 4242,
  fileOps: { read: new Set<string>(), written: new Set<string>(), edited: new Set<string>() },
  settings: { enabled: true, reserveTokens: 100000, keepRecentTokens: 20000 },
  ...overrides,
});

export const eventOf = (
  messages: AgentMessage[],
  overrides: Partial<Event["preparation"]> = {},
  branchEntries: Event["branchEntries"] = [],
): Event => ({
  type: "session_before_compact",
  preparation: preparationOf(messages, overrides),
  branchEntries,
  reason: "threshold",
  willRetry: false,
  signal: new AbortController().signal,
});

export const priorHookOf = (readFiles: string[], modifiedFiles: string[]): Event["branchEntries"][number] => ({
  type: "compaction",
  id: "compaction-prior",
  parentId: null,
  timestamp: "2026-01-01T00:00:00.000Z",
  summary: "prior",
  firstKeptEntryId: "keep-1",
  tokensBefore: 0,
  fromHook: true,
  details: { readFiles, modifiedFiles },
});

export const registryOf = (
  complete: Registry["complete"],
  found = true,
): { registry: Registry; calls: Parameters<Registry["complete"]>[] } => {
  const calls: Parameters<Registry["complete"]>[] = [];
  const haiku = found ? { id: HAIKU_MODEL, maxTokens: 200000 } : undefined;
  return {
    calls,
    registry: {
      find: (provider: string, modelId: string) => (provider === HAIKU_PROVIDER && modelId === HAIKU_MODEL ? haiku : undefined),
      complete: (...args) => {
        calls.push(args);
        return complete(...args);
      },
    },
  };
};

export const settled = async (event: Event, ctx: Context, enabled = true): Promise<Awaited<ReturnType<typeof summarizeSession>>> => summarizeSession(event, ctx, enabled);
