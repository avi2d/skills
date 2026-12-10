import { describe, expect, test } from "bun:test";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { ModelRegistry } from "@earendil-works/pi-coding-agent";
import { historyPromptOf, turnPrefixPromptOf } from "../../harness/pi/extensions/haiku-compaction";
import { HISTORY_SUMMARY_HEADINGS, TURN_PREFIX_SUMMARY_HEADINGS } from "../../harness/pi/extensions/haiku-compaction/prompts";
import { runArm } from "../../scripts/replay-haiku-compaction/models";
import historySummary from "../fixtures/haiku-compaction-session-2026-12-09.json";
import { saidBy, valueOf } from "../lib/effect";

const prefixSummary = "## Original Request\nContinue the work.\n\n## Still Open\n- Check the result.\n\n## Context Needed to Continue\n- The current request.";

const model = { provider: "claude-bridge", id: "claude-haiku-5-5", maxTokens: 4000 };

function registryOf(replies: readonly string[]): { registry: ModelRegistry; calls: () => number } {
  let calls = 0;
  const registry = {
    find: () => model,
    complete: (): Promise<AssistantMessage> => {
      const text = replies[calls++] ?? expect.unreachable("unexpected completion attempt");
      return Promise.resolve({
        role: "assistant",
        content: [{ type: "text", text }],
        api: "claude-bridge",
        provider: model.provider,
        model: model.id,
        stopReason: "stop",
        timestamp: 0,
        usage: {
          input: 10, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 30,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      });
    },
  } as unknown as ModelRegistry;
  return { registry, calls: () => calls };
}

const cases = [
  {
    kind: "history",
    prompt: historyPromptOf("User: continue the work.", undefined, undefined),
    headings: HISTORY_SUMMARY_HEADINGS,
    valid: historySummary,
    wrong: prefixSummary,
  },
  {
    kind: "turn prefix",
    prompt: turnPrefixPromptOf("User: continue the work."),
    headings: TURN_PREFIX_SUMMARY_HEADINGS,
    valid: prefixSummary,
    wrong: historySummary,
  },
];

describe("replay prompt-specific summary acceptance", () => {
  test.each(cases)("$kind retries the opposite format instead of accepting it", async ({ prompt, headings, valid, wrong }) => {
    const { registry, calls } = registryOf([wrong, valid]);
    const result = await valueOf(runArm(registry, model, prompt, 4000, headings));
    expect(result.text).toBe(valid);
    expect(calls()).toBe(2);
  });

  test.each(cases)("$kind rejects the opposite format after exhausting retries", async ({ prompt, headings, wrong }) => {
    const { registry, calls } = registryOf([wrong, wrong, wrong]);
    expect(await saidBy(runArm(registry, model, prompt, 4000, headings))).toBe(
      "empty summary from claude-bridge/claude-haiku-5-5",
    );
    expect(calls()).toBe(3);
  });

  test.each(cases)("$kind accepts its own format without retrying", async ({ prompt, headings, valid }) => {
    const { registry, calls } = registryOf([valid]);
    const result = await valueOf(runArm(registry, model, prompt, 4000, headings));
    expect(result.text).toBe(valid);
    expect(calls()).toBe(1);
  });
});
