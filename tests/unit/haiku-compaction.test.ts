import { describe, expect, test } from "bun:test";
import type { AssistantMessage, Usage } from "@earendil-works/pi-ai";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import extension from "../../harness/pi/extensions/haiku-compaction";
import promptContract from "../fixtures/haiku-compaction-prompts.json";
import localSessionSummary from "../fixtures/haiku-compaction-session-2026-12-09.json";
import {
  HAIKU_MODEL,
  HAIKU_PROVIDER,
  combineUsage,
  conversationOf,
  fileListsOf,
  mergeSplitSummary,
  haikuCompactionEnabled,
  isMuseSession,
  summarizeSession,
  withFileOps,
  type Context,
  type Pi,
} from "../../harness/pi/extensions/haiku-compaction";

type Event = Parameters<typeof summarizeSession>[0];

const OPUS = { provider: "claude-bridge", id: "claude-opus-5-5" };
const MUSE = { provider: "opencode-go", id: "muse-spark-1.3-contributor" };
type Registry = Context["modelRegistry"];

const usageOf = (input: number, output: number): Usage => ({
  input,
  output,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: input + output,
  cost: { input, output, cacheRead: 0, cacheWrite: 0, total: input + output },
});

const responseOf = (text: string, usage: Usage = usageOf(10, 20)): AssistantMessage => ({
  role: "assistant",
  content: [{ type: "text", text }],
  api: "claude-bridge",
  provider: "claude-bridge",
  model: HAIKU_MODEL,
  usage,
  stopReason: "stop",
  timestamp: Date.now(),
});

const historySummaryOf = (marker: string): string =>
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

const prefixSummaryOf = (marker: string): string =>
  ["## Original Request", marker, "", "## Still Open", "- item in `path.ts`", "", "## Context Needed to Continue", "- `path.ts`"].join(
    "\n",
  );

const REFUSAL_TEXT =
  "I'm not able to produce this checkpoint as requested. The environment block at the end of the material I was given describes a different working directory (`/tmp/fm-skills-97/work/TA-pr2`) and a different task. I can't confirm which session the checkpoint is meant to cover.";

const userOf = (text: string): AgentMessage => ({ role: "user", content: text, timestamp: 0 });

const readCallOf = (path: string): AgentMessage => ({
  ...responseOf(""),
  content: [{ type: "toolCall", id: "call-" + path, name: "read", arguments: { path } }],
  stopReason: "toolUse",
});

const readResultOf = (path: string, text: string, isError = false): AgentMessage => ({
  role: "toolResult",
  toolCallId: "call-" + path,
  toolName: "read",
  content: [{ type: "text", text }],
  isError,
  timestamp: 0,
});

const promptsSent = async (event: Event, model = OPUS): Promise<string[]> => {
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

const eventOf = (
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

const priorHookOf = (readFiles: string[], modifiedFiles: string[]): Event["branchEntries"][number] => ({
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

const registryOf = (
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

const settled = async (event: Event, ctx: Context, enabled = true) => summarizeSession(event, ctx, enabled);

describe("haiku-compaction", () => {
  test("the extension registers for the compact hook", async () => {
    type Handler = Parameters<Pi["on"]>[1];
    const seen: { name: string; handler: Handler }[] = [];
    let settings: unknown = { haikuCompaction: { enabled: false } };
    const pi: Pi = {
      on: (name, handler) => {
        seen.push({ name, handler });
        return () => {};
      },
      getSettings: () => settings,
    };
    extension(pi);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.name).toBe("session_before_compact");
    const handler = seen[0]?.handler ?? expect.unreachable("a handler is registered");
    const { registry, calls } = registryOf(async () => responseOf(historySummaryOf("summary work.")));
    const ctx: Context = { model: OPUS, modelRegistry: registry };
    expect(await handler({ type: "other" }, ctx)).toBeUndefined();
    expect(calls).toEqual([]);
    expect(await handler(eventOf([userOf("hi")]), ctx)).toBeUndefined();
    expect(calls).toEqual([]);
    settings = {};
    const enabled = await handler(eventOf([userOf("hi")]), ctx);
    expect(enabled?.compaction?.summary).toContain("summary");
    expect(calls).toHaveLength(1);
  });

  test("summarizes a session on any provider and model with Haiku instead of leaving some to pi's own compaction", async () => {
    const models: Context["model"][] = [
      { provider: "openrouter", id: "deepseek/deepseek-v4-pro-0813" },
      { provider: "openrouter", id: "z-ai/glm-5.3" },
      { provider: "opencode-go", id: "deepseek-v4-pro" },
      { provider: "openai", id: "gpt-4.1" },
      { provider: "openai", id: "gpt-6.9-terra" },
      { provider: "openai-codex", id: "gpt-6.2-sol" },
      { provider: "claude-bridge" },
      undefined,
    ];
    for (const model of models) {
      const { registry, calls } = registryOf(async () => responseOf(historySummaryOf("Haiku wrote this.")));
      const result = await settled(eventOf([userOf("do the thing")]), { model, modelRegistry: registry }, true);
      const label = `${model?.provider}/${model?.id}`;
      expect(result?.compaction?.summary, label).toContain("Haiku wrote this.");
      expect(result?.compaction?.firstKeptEntryId, label).toBe("keep-1");
      expect(calls, label).toHaveLength(1);
      expect(calls[0]?.[0].id, label).toBe(HAIKU_MODEL);
    }
  });

  test("summarizes a Muse session with Haiku and keeps pi's entry fields", async () => {
    const { registry, calls } = registryOf(async () => responseOf(historySummaryOf("Haiku wrote this.")));
    const result = await settled(eventOf([userOf("do the thing")]), { model: MUSE, modelRegistry: registry }, true);
    expect(result?.compaction?.summary).toContain("Haiku wrote this.");
    expect(result?.compaction?.firstKeptEntryId).toBe("keep-1");
    expect(result?.compaction?.usage).toEqual(usageOf(10, 20));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0].id).toBe(HAIKU_MODEL);
  });

  test("the kill switch also leaves a Muse session for pi's own compaction", async () => {
    const { registry, calls } = registryOf(async () => responseOf("summary"));
    const result = await settled(eventOf([userOf("hi")]), { model: MUSE, modelRegistry: registry }, haikuCompactionEnabled({ haikuCompaction: { enabled: false } }));
    expect(result).toBeUndefined();
    expect(calls).toEqual([]);
  });

  test("summarizes a Claude session with Haiku and keeps pi's entry fields", async () => {
    const { registry, calls } = registryOf(async () => responseOf(historySummaryOf("Haiku wrote this.")));
    const result = await settled(eventOf([userOf("do the thing")]), { model: OPUS, modelRegistry: registry }, true);
    expect(result?.compaction?.summary).toContain("Haiku wrote this.");
    expect(result?.compaction?.firstKeptEntryId).toBe("keep-1");
    expect(result?.compaction?.tokensBefore).toBe(4242);
    expect(result?.compaction?.usage).toEqual(usageOf(10, 20));
    expect(result?.compaction?.details).toEqual({ readFiles: [], modifiedFiles: [] });
    expect(calls).toHaveLength(1);
    const first = calls[0] ?? expect.unreachable("Haiku is called once");
    expect(first[0].id).toBe(HAIKU_MODEL);
  });

  test("stays on when the kill switch is absent", async () => {
    const { registry } = registryOf(async () => responseOf(historySummaryOf("summary work.")));
    const result = await settled(eventOf([userOf("hi")]), { model: OPUS, modelRegistry: registry }, haikuCompactionEnabled({}));
    expect(result?.compaction?.summary).toContain("summary");
  });

  test("fails open when the kill switch is off", async () => {
    const { registry, calls } = registryOf(async () => responseOf("summary"));
    const result = await settled(eventOf([userOf("hi")]), { model: OPUS, modelRegistry: registry }, haikuCompactionEnabled({ haikuCompaction: { enabled: false } }));
    expect(result).toBeUndefined();
    expect(calls).toEqual([]);
  });

  test("fails open when Haiku is not in the registry", async () => {
    const { registry, calls } = registryOf(async () => responseOf("summary"), false);
    const result = await settled(eventOf([userOf("hi")]), { model: OPUS, modelRegistry: registry }, true);
    expect(result).toBeUndefined();
    expect(calls).toEqual([]);
  });

  test("fails open when Haiku errors", async () => {
    const { registry } = registryOf(async () => {
      throw new Error("provider down");
    });
    const result = await settled(eventOf([userOf("hi")]), { model: OPUS, modelRegistry: registry }, true);
    expect(result).toBeUndefined();
  });

  test("fails open on an empty summary", async () => {
    const { registry } = registryOf(async () => responseOf("   \n  "));
    const result = await settled(eventOf([userOf("hi")]), { model: OPUS, modelRegistry: registry }, true);
    expect(result).toBeUndefined();
  });

  test("fails open on a length stop", async () => {
    const failedLength = { ...responseOf(historySummaryOf("Partial.")), stopReason: "length" as const };
    const { registry: lengthRegistry } = registryOf(async () => failedLength);
    const lengthResult = await settled(eventOf([userOf("hi")]), { model: OPUS, modelRegistry: lengthRegistry }, true);
    expect(lengthResult).toBeUndefined();
  });

  test("fails open on an error stop", async () => {
    const failed = { ...responseOf(historySummaryOf("Partial.")), stopReason: "error" as const };
    const { registry } = registryOf(async () => failed);
    const result = await settled(eventOf([userOf("hi")]), { model: OPUS, modelRegistry: registry }, true);
    expect(result).toBeUndefined();
  });

  test("fails open when Haiku calls a tool", async () => {
    const tooling: AssistantMessage = {
      ...responseOf(historySummaryOf("Summary.")),
      content: [
        { type: "text", text: historySummaryOf("Summary.") },
        { type: "toolCall", id: "call-1", name: "read", arguments: { path: "notes.txt" } },
      ],
    };
    const { registry } = registryOf(async () => tooling);
    const result = await settled(eventOf([userOf("hi")]), { model: OPUS, modelRegistry: registry }, true);
    expect(result).toBeUndefined();
  });

  test("rejects a Haiku refusal as the session summary instead of saving the refusal", async () => {
    const { registry } = registryOf(async () => responseOf(REFUSAL_TEXT));
    const result = await settled(eventOf([userOf("hi")]), { model: OPUS, modelRegistry: registry }, true);
    expect(result).toBeUndefined();
  });

  test("rejects a refusal turn prefix as the checkpoint instead of saving the refusal", async () => {
    const { registry } = registryOf(async () => responseOf(REFUSAL_TEXT));
    const event = eventOf([], { isSplitTurn: true, turnPrefixMessages: [userOf("later")] });
    const result = await settled(event, { model: OPUS, modelRegistry: registry }, true);
    expect(result).toBeUndefined();
  });

  test("keeps the local 2026-12-09 checkpoint instead of rejecting suffixed or missing optional headings", async () => {
    const initial = eventOf([userOf("continue")]);
    for (const previousSummary of [undefined, "Earlier checkpoint."]) {
      const { registry } = registryOf(async () => responseOf(localSessionSummary));
      const event = { ...initial, preparation: { ...initial.preparation, previousSummary }, customInstructions: "measure costs" };
      const result = await settled(event, { model: OPUS, modelRegistry: registry });
      expect(result?.compaction?.summary).toBe(localSessionSummary);
    }
  });

  test.each([
    ["history accepts four headings with mixed case and suffixes", "# gOaL (brief)\n### Constraints (brief)\n##### Open items\n###### Next\n## Extra", false, true],
    ["history rejects three of seven headings", "## Goal\n## Constraints\n## Open items", false, false],
    ["history rejects a majority without Goal", "## Constraints\n## Open items\n## Next\n## Finished", false, false],
    ["history rejects duplicate headings below half", "## Goal\n## Goal\n## Constraints\n## Constraints", false, false],
    ["history rejects heading text continued without whitespace", "## Goalkeeper\n## Constraints\n## Open items\n## Next", false, false],
    ["history rejects a heading with seven hashes", "####### Goal\n## Constraints\n## Open items\n## Next", false, false],
    ["prefix accepts two headings with mixed case and suffixes", "# oRiGiNaL ReQuEsT (brief)\n###### Still Open (brief)\n## Extra", true, true],
    ["prefix rejects only Original Request", "## Original Request", true, false],
    ["prefix rejects a majority without Original Request", "## Still Open\n## Context Needed to Continue", true, false],
    ["prefix rejects duplicate headings below half", "## Original Request\n## Original Request", true, false],
    ["prefix rejects heading text continued without whitespace", "## Original Requests\n## Still Open", true, false],
    ["prefix rejects history headings", historySummaryOf("Wrong format."), true, false],
    ["history rejects prefix headings", prefixSummaryOf("Wrong format."), false, false],
  ] as const)("%s", async (_name, text, split, accepted) => {
    const { registry } = registryOf(async () => responseOf(text));
    const event = split
      ? eventOf([], { isSplitTurn: true, turnPrefixMessages: [userOf("continue")] })
      : eventOf([userOf("continue")]);
    const result = await settled(event, { model: OPUS, modelRegistry: registry });
    if (accepted) expect(result?.compaction?.summary).toContain(text);
    else expect(result).toBeUndefined();
  });

  test("keeps a well-formed checkpoint instead of falling back to pi's own compaction", async () => {
    const { registry } = registryOf(async () => responseOf(historySummaryOf("Checkpoint work.")));
    const result = await settled(eventOf([userOf("hi")]), { model: OPUS, modelRegistry: registry }, true);
    expect(result?.compaction?.summary).toContain("Checkpoint work.");
  });

  test("keeps a split-turn checkpoint under its own headings instead of falling back to pi's own compaction", async () => {
    const seen: string[] = [];
    const { registry } = registryOf(async (_model, context) => {
      seen.push(context.messages[0]?.content[0]?.text ?? expect.unreachable("a user message is sent"));
      return responseOf(seen.length === 1 ? historySummaryOf("Split history.") : prefixSummaryOf("Split prefix."));
    });
    const event = eventOf([userOf("early")], { isSplitTurn: true, turnPrefixMessages: [userOf("later")] });
    const result = await settled(event, { model: OPUS, modelRegistry: registry }, true);
    expect(result?.compaction?.summary).toContain("Split history.");
    expect(result?.compaction?.summary).toContain("Split prefix.");
    expect(result?.compaction?.summary).toContain("**Turn Context (split turn):**");
  });

  test("fails open on abort", async () => {
    const { registry, calls } = registryOf(async () => responseOf(historySummaryOf("Summary.")));
    const controller = new AbortController();
    controller.abort();
    const event = eventOf([userOf("hi")]);
    const result = await settled({ ...event, signal: controller.signal }, { model: OPUS, modelRegistry: registry }, true);
    expect(result).toBeUndefined();
    expect(calls).toEqual([]);
  });

  test.each([false, true])("rejects a valid reply after abort during the call, split=%s", async (split) => {
    const controller = new AbortController();
    const { registry, calls } = registryOf(async () => {
      controller.abort();
      return responseOf(split ? prefixSummaryOf("Summary.") : historySummaryOf("Summary."));
    });
    const event = split
      ? eventOf([], { isSplitTurn: true, turnPrefixMessages: [userOf("continue")] })
      : eventOf([userOf("continue")]);
    const result = await settled({ ...event, signal: controller.signal }, { model: OPUS, modelRegistry: registry });
    expect(result).toBeUndefined();
    expect(calls).toHaveLength(1);
  });

  test("merges a split turn the way pi does", async () => {
    const seen: string[] = [];
    const { registry, calls } = registryOf(async (_model, context) => {
      seen.push(context.messages[0]?.content[0]?.text ?? expect.unreachable("a user message is sent"));
      return responseOf(seen.length === 1 ? historySummaryOf("History.") : prefixSummaryOf("Prefix checkpoint."), usageOf(seen.length, seen.length * 10));
    });
    const event = eventOf(
      [userOf("early work")],
      {
        isSplitTurn: true,
        turnPrefixMessages: [userOf("later work")],
        fileOps: { read: new Set(["b.ts", "a.ts"]), written: new Set<string>(), edited: new Set(["b.ts"]) },
      },
      [priorHookOf(["prior.ts"], ["edited-prior.ts"])],
    );
    const result = await settled(event, { model: OPUS, modelRegistry: registry }, true);
    expect(calls).toHaveLength(2);
    expect(result?.compaction?.summary).toContain("History.");
    expect(result?.compaction?.summary).toContain("**Turn Context (split turn):**");
    expect(result?.compaction?.summary).toContain("Prefix checkpoint.");
    expect(result?.compaction?.summary).toContain("<read-files>\na.ts\nprior.ts\n</read-files>");
    expect(result?.compaction?.summary).toContain("<modified-files>\nb.ts\nedited-prior.ts\n</modified-files>");
    expect(result?.compaction?.details).toEqual({ readFiles: ["a.ts", "prior.ts"], modifiedFiles: ["b.ts", "edited-prior.ts"] });
    expect(result?.compaction?.usage).toEqual(usageOf(3, 30));
  });

  test("reuses a previous summary without a second history call when nothing new arrived", async () => {
    const { registry, calls } = registryOf(async () => responseOf(prefixSummaryOf("Prefix checkpoint."), usageOf(7, 8)));
    const event = eventOf([], { isSplitTurn: true, turnPrefixMessages: [userOf("later")], previousSummary: "OLD" });
    const result = await settled(event, { model: OPUS, modelRegistry: registry }, true);
    expect(calls).toHaveLength(1);
    expect(result?.compaction?.summary).toContain("OLD");
    expect(result?.compaction?.summary).toContain("Turn Context (split turn)");
    expect(result?.compaction?.usage).toEqual(usageOf(7, 8));
  });

  test("marks absent history the way pi does", async () => {
    const { registry } = registryOf(async () => responseOf(prefixSummaryOf("Prefix checkpoint.")));
    const event = eventOf([], { isSplitTurn: true, turnPrefixMessages: [userOf("later")] });
    const result = await settled(event, { model: OPUS, modelRegistry: registry }, true);
    expect(result?.compaction?.summary).toContain("No prior history.");
  });

  test("emits the checkpoint prompt contract without substituting pi's done-list prompts", async () => {
    const emitted: Record<string, { systemPrompt: string | undefined; prompt: string }[]> = {};
    for (const [provider, model] of [["claude", OPUS], ["muse", MUSE]] as const) {
      const initial = eventOf([userOf("chat")]);
      const update = eventOf([userOf("chat")], { previousSummary: "OLD" });
      const scenarios = {
        initial,
        focused: { ...initial, customInstructions: "costs" },
        update,
        focusedUpdate: { ...update, customInstructions: "costs" },
        prefix: eventOf([], { isSplitTurn: true, turnPrefixMessages: [userOf("chat")] }),
      };
      for (const [kind, event] of Object.entries(scenarios)) {
        const { registry, calls } = registryOf(async () => responseOf("Summary."));
        await settled(event, { model, modelRegistry: registry }, true);
        emitted[`${provider}-${kind}`] = calls.map(([, context]) => ({
          systemPrompt: context.systemPrompt,
          prompt: context.messages[0]?.content[0]?.text ?? expect.unreachable("a prompt is sent"),
        }));
      }
    }
    expect(emitted).toEqual(promptContract);
  });

  test("only a Muse session counts as Muse, not another provider carrying a Muse id", () => {
    expect(isMuseSession(MUSE)).toBe(true);
    expect(isMuseSession({ provider: "opencode-go", id: "muse-spark-1.4" })).toBe(true);
    expect(isMuseSession(OPUS)).toBe(false);
    expect(isMuseSession({ provider: "opencode-go", id: "glm-5.3" })).toBe(false);
    expect(isMuseSession({ provider: "openrouter", id: "muse-spark-1.3-contributor" })).toBe(false);
    expect(isMuseSession({ provider: "opencode-go" })).toBe(false);
    expect(isMuseSession(undefined)).toBe(false);
  });

  test("merges a split summary the way pi does", () => {
    expect(mergeSplitSummary("H", "P")).toBe("H\n\n---\n\n**Turn Context (split turn):**\n\nP");
  });

  test("keeps file tags and details sorted without duplicating modified files as reads", () => {
    const ops = { read: new Set(["c.ts", "b.ts", "a.ts"]), edited: new Set(["c.ts", "b.ts"]), written: new Set(["d.ts", "b.ts"]) };
    expect(fileListsOf(ops)).toEqual({ readFiles: ["a.ts"], modifiedFiles: ["b.ts", "c.ts", "d.ts"] });
    expect(withFileOps("S", ops)).toBe("S\n\n<read-files>\na.ts\n</read-files>\n\n<modified-files>\nb.ts\nc.ts\nd.ts\n</modified-files>");
    expect(withFileOps("S", { read: new Set<string>(), edited: new Set<string>(), written: new Set<string>() })).toBe("S");
  });

  test("sums usage the way pi does", () => {
    const first = { ...usageOf(1, 2), reasoning: 5 };
    const second = { ...usageOf(10, 20), cacheWrite1h: 3 };
    expect(combineUsage(first, second)).toEqual({
      input: 11,
      output: 22,
      cacheRead: 0,
      cacheWrite: 0,
      cacheWrite1h: 3,
      reasoning: 5,
      totalTokens: 33,
      cost: { input: 11, output: 22, cacheRead: 0, cacheWrite: 0, total: 33 },
    });
  });

  test("successive compactions retain earlier hook files instead of dropping or reclassifying them as reads", async () => {
    const scenarios: Partial<Event["preparation"]>[] = [
      {},
      { isSplitTurn: true, turnPrefixMessages: [userOf("current")] },
      { messagesToSummarize: [], isSplitTurn: true, turnPrefixMessages: [userOf("current")] },
    ];
    for (const scenario of scenarios) {
      let call = 0;
      const { registry } = registryOf(async () => {
        call++;
        const prefix = scenario.isSplitTurn && (scenario.messagesToSummarize?.length === 0 || call === 2);
        return responseOf(prefix ? prefixSummaryOf("Done.") : historySummaryOf("Done."));
      });
      const fileOps = { read: new Set(["c.ts", "b.ts"]), written: new Set(["a.ts"]), edited: new Set(["f.ts"]) };
      const event = eventOf(
        [userOf("new work")],
        { fileOps, previousSummary: "OLD", ...scenario },
        [priorHookOf(["a.ts", "d.ts"], ["b.ts"]), priorHookOf(["d.ts"], ["e.ts", "b.ts"])],
      );
      const result = await settled(event, { model: OPUS, modelRegistry: registry }, true);
      expect(result?.compaction?.details).toEqual({ readFiles: ["c.ts", "d.ts"], modifiedFiles: ["a.ts", "b.ts", "e.ts", "f.ts"] });
      expect(result?.compaction?.summary).toContain("<read-files>\nc.ts\nd.ts\n</read-files>");
      expect(result?.compaction?.summary).toContain("<modified-files>\na.ts\nb.ts\ne.ts\nf.ts\n</modified-files>");
      expect(fileOps).toEqual({ read: new Set(["c.ts", "b.ts"]), written: new Set(["a.ts"]), edited: new Set(["f.ts"]) });
    }
  });

  test("lists every file of a large span instead of capping at the newest 20", async () => {
    const names = Array.from({ length: 25 }, (_, index) => `f${String(index).padStart(2, "0")}.ts`);
    const historyS = historySummaryOf("S.");
    const { registry } = registryOf(async () => responseOf(historyS));
    const event = eventOf([userOf("read everything")], { fileOps: { read: new Set(names), written: new Set<string>(), edited: new Set(names.slice(0, 3)) } });
    const result = await settled(event, { model: OPUS, modelRegistry: registry }, true);
    expect(result?.compaction?.details).toEqual({ readFiles: names.slice(3), modifiedFiles: names.slice(0, 3) });
    expect(result?.compaction?.summary).toBe(`${historyS}\n\n<read-files>\n${names.slice(3).join("\n")}\n</read-files>\n\n<modified-files>\nf00.ts\nf01.ts\nf02.ts\n</modified-files>`);
    expect(result?.compaction?.summary).not.toContain("more files not listed");
  });

  test("a finished turn's tool output reaches Haiku as a stub with its size, not the output itself", async () => {
    const [history] = await promptsSent(eventOf([userOf("read the notes"), readCallOf("notes.txt"), readResultOf("notes.txt", "alpha-bravo ".repeat(20))]));
    expect(history).not.toContain("alpha-bravo");
    expect(history).toContain("[Tool result]: [output hidden before summarizing: 240 chars]");
    expect(history).toContain('read(path="notes.txt")');
  });

  test("a short tool result reaches Haiku whole instead of as a stub", async () => {
    const sha = "da39a3ee5e6b4b0d3255bfef95601890afd80709";
    const [history] = await promptsSent(eventOf([userOf("what changed"), readCallOf("sha.txt"), readResultOf("sha.txt", sha)]));
    expect(history).toContain(sha);
    expect(history).not.toContain("output hidden");
  });

  test("a stubbed tool result keeps every URL the output held, in every session kind", async () => {
    const body = `${"release notes ".repeat(20)}https://github.com/o/r/pull/123${" packed changes ".repeat(20)}https://example.com/docs`;
    for (const model of [OPUS, MUSE]) {
      const [history] = await promptsSent(eventOf([userOf("read the notes"), readCallOf("notes.txt"), readResultOf("notes.txt", body)]), model);
      expect(history).toContain("https://github.com/o/r/pull/123");
      expect(history).toContain("https://example.com/docs");
      expect(history).not.toContain("release notes release notes");
      expect(history).toContain("output hidden before summarizing:");
    }
  });

  test("a result that is mostly URLs reaches Haiku whole when its stub would be longer", async () => {
    const links = ["https://example.com/alpha/pull/1", "https://example.com/beta/pull/22", "https://example.com/gamma/pull/333", "https://example.com/delta/pull/4444"].join(" ");
    const [history] = await promptsSent(eventOf([userOf("list the pulls"), readCallOf("pulls.txt"), readResultOf("pulls.txt", links)]));
    expect(history).toContain(links);
    expect(history).not.toContain("output hidden");
  });

  test("a stubbed result carries markdown-wrapped URLs without the wrapping", async () => {
    const body = `${"changelog entries ".repeat(20)}\`https://example.com/docs\` and **https://example.com/api**`;
    const [history] = await promptsSent(eventOf([userOf("read the changelog"), readCallOf("notes.txt"), readResultOf("notes.txt", body)]));
    expect(history).toContain("https://example.com/docs");
    expect(history).toContain("https://example.com/api");
    expect(history).not.toContain("docs`");
    expect(history).not.toContain("api**");
  });

  test("a stubbed result keeps a URL with balanced parentheses whole", async () => {
    const body = `${"search results ".repeat(20)}https://en.wikipedia.org/wiki/Rust_(programming_language) and [docs](https://example.com/api) |[pr](https://github.com/o/r/pull/1)| _[more](https://example.com/more)_ [a](https://x.y/a)[b](https://x.y/b) (see https://example.com/notes.)`;
    const [history] = await promptsSent(eventOf([userOf("search the web"), readCallOf("web.txt"), readResultOf("web.txt", body)]));
    expect(history).toContain("https://en.wikipedia.org/wiki/Rust_(programming_language)");
    expect(history).toContain("https://example.com/api");
    expect(history).not.toContain("api)");
    expect(history).toContain("https://github.com/o/r/pull/1");
    expect(history).not.toContain("https://github.com/o/r/pull/1)|");
    expect(history).toContain("https://example.com/more");
    expect(history).not.toContain("https://example.com/more)_");
    expect(history).toContain("https://x.y/a");
    expect(history).toContain("https://x.y/b");
    expect(history).not.toContain("https://x.y/a)[b");
    expect(history).toContain("https://example.com/notes");
    expect(history).not.toContain("https://example.com/notes.");
  });

  test("a result with no text leaves Haiku no stub line instead of a zero-char stub", async () => {
    const shot: AgentMessage = {
      role: "toolResult",
      toolCallId: "call-shot",
      toolName: "read",
      content: [{ type: "image", data: "aGk=", mimeType: "image/png" }],
      isError: false,
      timestamp: 0,
    };
    const [history] = await promptsSent(eventOf([userOf("look at this"), readCallOf("shot.png"), shot]));
    expect(history).not.toContain("output hidden");
    expect(history).not.toContain("0 chars");
  });

  test("a failed tool call's error reaches Haiku whole instead of as a stub", async () => {
    const [history] = await promptsSent(eventOf([userOf("read it"), readCallOf("gone.txt"), readResultOf("gone.txt", "ENOENT: no such file gone.txt\n    at openSync (node:internal/fs:594:3)\n".repeat(4), true)]));
    expect(history).toContain("ENOENT: no such file gone.txt");
    expect(history).not.toContain("output hidden");
  });

  test("the split turn's prefix keeps its tool output while the history before it is hidden", async () => {
    const [history, prefix] = await promptsSent(
      eventOf([userOf("earlier"), readCallOf("old.txt"), readResultOf("old.txt", "old-body ".repeat(20))], {
        isSplitTurn: true,
        turnPrefixMessages: [userOf("current"), readCallOf("new.txt"), readResultOf("new.txt", "new-body ".repeat(20))],
      }),
    );
    expect(history).not.toContain("old-body");
    expect(prefix).toContain("new-body");
    expect(prefix).not.toContain("output hidden");
  });

  test("every Haiku call has room for a 5,000-character Cyrillic summary yet stays far below the session reserve", async () => {
    const cyrillicTokensFor5000Chars = 2500;
    const seenShort: string[] = [];
    const { registry, calls } = registryOf(async (_model, context) => {
      seenShort.push(context.messages[0]?.content[0]?.text ?? expect.unreachable("a user message is sent"));
      return responseOf(seenShort.length === 1 ? historySummaryOf("Short.") : prefixSummaryOf("Short prefix."));
    });
    await settled(
      eventOf([userOf("earlier")], { isSplitTurn: true, turnPrefixMessages: [userOf("current")] }),
      { model: OPUS, modelRegistry: registry },
      true,
    );
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call[2].maxTokens).toBeGreaterThanOrEqual(cyrillicTokensFor5000Chars);
      expect(call[2].maxTokens).toBeLessThanOrEqual(2 * cyrillicTokensFor5000Chars);
    }
  });

  test("reads the kill switch the way pi holds it", () => {
    expect(haikuCompactionEnabled({})).toBe(true);
    expect(haikuCompactionEnabled({ haikuCompaction: { enabled: true } })).toBe(true);
    expect(haikuCompactionEnabled({ haikuCompaction: { enabled: false } })).toBe(false);
    expect(haikuCompactionEnabled("nope")).toBe(true);
    expect(haikuCompactionEnabled(null)).toBe(true);
    expect(conversationOf([userOf("hello")])).toContain("hello");
  });
});

