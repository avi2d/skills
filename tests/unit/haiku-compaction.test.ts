import { describe, expect, test } from "bun:test";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import extension from "../../harness/pi/extensions/haiku-compaction";
import promptContract from "../fixtures/haiku-compaction-prompts.json";
import localSessionSummary from "../fixtures/haiku-compaction-session-2026-12-09.json";
import {
  HAIKU_MODEL,
  combineUsage,
  conversationOf,
  fileListsOf,
  mergeSplitSummary,
  haikuCompactionEnabled,
  isMuseSession,
  withFileOps,
  type Context,
  type Pi,
} from "../../harness/pi/extensions/haiku-compaction";
import {
  MUSE,
  OPUS,
  REFUSAL_TEXT,
  eventOf,
  historySummaryOf,
  prefixSummaryOf,
  priorHookOf,
  registryOf,
  responseOf,
  settled,
  usageOf,
  userOf,
  type Event,
} from "../lib/haiku-compaction";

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
    for (const previous of [{}, { previousSummary: "Earlier checkpoint." }]) {
      const { registry } = registryOf(async () => responseOf(localSessionSummary));
      const event = { ...initial, preparation: { ...initial.preparation, ...previous }, customInstructions: "measure costs" };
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

