import { describe, expect, test } from "bun:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  contextUsed,
  displayAgent,
  elapsed,
  family,
  FAMILY_MARK,
  hcLabelArgs,
  hcTerminalId,
  herdrPane,
  inForegroundJob,
  install,
  installHcLabel,
  MAX_TOKEN,
  metadataRequest,
  MODEL_LABEL_KEY,
  modelLabel,
  REFRESH_MS,
  retractRequest,
  SOURCE,
  tokenCount,
  thinkingMark,
  tokensOf,
  type Clock,
  type Context,
  type MetadataRequest,
  type Pi,
  type Request,
  type Snapshot,
  type Usage,
} from "../../harness/pi/extensions/herdr-model-label";

describe("herdrPane", () => {
  const inside = { HERDR_ENV: "1", HERDR_SOCKET_PATH: "/run/herdr.sock", HERDR_PANE_ID: "w1-2" };

  test("finds the pane and socket inside herdr", () => {
    expect(herdrPane(inside, "linux")).toEqual({ socket: "/run/herdr.sock", pane: "w1-2" });
  });

  test("reaches the socket through a named pipe on Windows", () => {
    expect(herdrPane(inside, "win32")?.socket).toBe("\\\\.\\pipe\\/run/herdr.sock");
  });

  test("is absent outside herdr or with either variable missing", () => {
    expect(herdrPane({}, "linux")).toBeUndefined();
    expect(herdrPane({ ...inside, HERDR_ENV: "0" }, "linux")).toBeUndefined();
    expect(herdrPane({ ...inside, HERDR_SOCKET_PATH: "" }, "linux")).toBeUndefined();
    expect(herdrPane({ ...inside, HERDR_PANE_ID: undefined }, "linux")).toBeUndefined();
  });
});

describe("inForegroundJob", () => {
  const reply = (pids: readonly number[]) =>
    JSON.stringify({ result: { type: "pane_process_info", process_info: { pane_id: "w1-2", foreground_processes: pids.map((pid) => ({ pid, name: "pi" })) } } });

  test("is true for a process in the pane's foreground job", () => {
    expect(inForegroundJob(reply([41, 42]), 42)).toBe(true);
  });

  test("is false for a process outside it, such as a pi nested in tmux", () => {
    expect(inForegroundJob(reply([41]), 42)).toBe(false);
    expect(inForegroundJob(reply([]), 42)).toBe(false);
  });

  test("is false when herdr gave no answer it can read", () => {
    expect(inForegroundJob(undefined, 42)).toBe(false);
    expect(inForegroundJob("not json", 42)).toBe(false);
    expect(inForegroundJob('{"error":{"code":"pane_not_found"}}', 42)).toBe(false);
    expect(inForegroundJob('{"result":{"process_info":{"foreground_processes":[{"pid":"42"}]}}}', 42)).toBe(false);
  });
});

test("displayAgent names the model and the thinking level", () => {
  expect(displayAgent("deepseek-v4-pro", "high")).toBe("pi · deepseek-v4-pro high");
});

test("tokenCount shortens to k and M", () => {
  expect(tokenCount(812)).toBe("812");
  expect(tokenCount(45_200)).toBe("45k");
  expect(tokenCount(128_000)).toBe("128k");
  expect(tokenCount(999_499)).toBe("999k");
  expect(tokenCount(999_500)).toBe("1M");
  expect(tokenCount(1_000_000)).toBe("1M");
  expect(tokenCount(1_048_576)).toBe("1M");
  expect(tokenCount(1_500_000)).toBe("1.5M");
});

test("thinkingMark shortens each level to one or two letters, and shows nothing for off", () => {
  expect(thinkingMark("off")).toBe("");
  expect(thinkingMark("minimal")).toBe("mn");
  expect(thinkingMark("low")).toBe("l");
  expect(thinkingMark("medium")).toBe("m");
  expect(thinkingMark("high")).toBe("h");
  expect(thinkingMark("xhigh")).toBe("xh");
  expect(thinkingMark("max")).toBe("mx");
});

describe("contextUsed", () => {
  test("prints the share used as a whole percent on a 1M window", () => {
    expect(contextUsed({ tokens: 412_000, contextWindow: 1_000_000 })).toBe("41%");
  });

  test("marks unknown usage on a 1M window as a percent", () => {
    expect(contextUsed({ tokens: null, contextWindow: 1_000_000 })).toBe("?%");
  });

  test("keeps used-over-window absolutes on a 200k window", () => {
    expect(contextUsed({ tokens: 90_000, contextWindow: 200_000 })).toBe("90k/200k");
    expect(contextUsed({ tokens: null, contextWindow: 200_000 })).toBe("?/200k");
  });

  test("keeps absolutes on the window just under 1M", () => {
    expect(contextUsed({ tokens: 450_000, contextWindow: 999_999 })).toBe("450k/1M");
  });

  test("is cleared when pi knows no window", () => {
    expect(contextUsed(undefined)).toBeNull();
    expect(contextUsed({ tokens: 10, contextWindow: 0 })).toBeNull();
  });
});

test("elapsed counts whole minutes, then hours and padded minutes", () => {
  expect(elapsed(59_999)).toBe("0m");
  expect(elapsed(12 * 60_000 + 30_000)).toBe("12m");
  expect(elapsed(59 * 60_000)).toBe("59m");
  expect(elapsed(65 * 60_000)).toBe("1h05m");
  expect(elapsed(26 * 3_600_000)).toBe("26h00m");
});

test("tokensOf keeps every value under 80 characters", () => {
  const long = "m".repeat(200);
  const tokens = tokensOf({ model: long, provider: "fake", thinking: "high", usage: undefined, elapsedMs: 0 } satisfies Snapshot);
  expect(tokens.model).toHaveLength(MAX_TOKEN);
  expect(displayAgent(long, "high")).toHaveLength(MAX_TOKEN);
});

test("tokensOf leads the model token with the model id, not a prefix", () => {
  const snapshot: Snapshot = { model: "deepseek-v4-pro", provider: "fake", thinking: "high", usage: undefined, elapsedMs: 0 };
  expect(tokensOf(snapshot).model).toBe("deepseek-v4-pro h");
});

test("tokensOf ends the model token at the model id when thinking is off", () => {
  const snapshot: Snapshot = { model: "deepseek-v4-pro", provider: "fake", thinking: "off", usage: undefined, elapsedMs: 0 };
  expect(tokensOf(snapshot).model).toBe("deepseek-v4-pro");
});

describe("family", () => {
  test("names the family by provider, and under opencode-go by model id", () => {
    expect(family({ provider: "claude-bridge", id: "claude-opus-5-5" })).toBe("claude");
    expect(family({ provider: "openai-codex", id: "gpt-6-luna" })).toBe("codex");
    expect(family({ provider: "openai", id: "gpt-6.1-sol" })).toBe("codex");
    expect(family({ provider: "opencode-go", id: "deepseek-v4-pro" })).toBe("deepseek");
    expect(family({ provider: "opencode-go", id: "muse-spark-1.3-contributor" })).toBe("muse");
  });

  test("is absent for a model it does not know", () => {
    expect(family({ provider: "opencode-go", id: "glm-5.3" })).toBeUndefined();
    expect(family({ provider: "anthropic", id: "claude-opus-5-5" })).toBeUndefined();
    expect(family({ provider: "fake", id: "deepseek-v4-pro" })).toBeUndefined();
  });
});

test("each family's mark is its Nerd Font or Unicode code point", () => {
  const marks: Readonly<Record<string, string>> = FAMILY_MARK;
  expect(marks).toEqual({
    claude: String.fromCodePoint(0xec82),
    codex: String.fromCodePoint(0xec81),
    deepseek: String.fromCodePoint(0xf18b4),
    muse: String.fromCodePoint(0x221e),
  });
});

describe("tokensOf with a known family", () => {
  const snapshot = (provider: string, model: string): Snapshot => ({ model, provider, thinking: "high", usage: undefined, elapsedMs: 0 });

  test("swaps the family name leading the model id for the family mark and two spaces", () => {
    expect(tokensOf(snapshot("claude-bridge", "claude-opus-5-5")).model).toBe(`${FAMILY_MARK.claude}  opus-5-5 h`);
    expect(tokensOf(snapshot("openai-codex", "gpt-6-luna")).model).toBe(`${FAMILY_MARK.codex}  6-luna h`);
    expect(tokensOf(snapshot("openai", "gpt-6.1-sol")).model).toBe(`${FAMILY_MARK.codex}  6.1-sol h`);
    expect(tokensOf(snapshot("opencode-go", "deepseek-v4-pro")).model).toBe(`${FAMILY_MARK.deepseek}  v4-pro h`);
    expect(tokensOf(snapshot("opencode-go", "muse-spark-1.3-contributor")).model).toBe(`${FAMILY_MARK.muse}  spark-1.3-c h`);
  });

  test("shortens a trailing -contributor to -c in the shown name, leaving display_agent whole", () => {
    expect(tokensOf(snapshot("opencode-go", "muse-spark-1.3-contributor")).model).toBe(`${FAMILY_MARK.muse}  spark-1.3-c h`);
    expect(metadataRequest("w1-2", snapshot("opencode-go", "muse-spark-1.3-contributor"), 7).params.display_agent).toBe(
      "pi · muse-spark-1.3-contributor high",
    );
  });

  test("keeps a model id that does not lead with the family name whole", () => {
    expect(tokensOf(snapshot("claude-bridge", "opus-5-5")).model).toBe(`${FAMILY_MARK.claude}  opus-5-5 h`);
    expect(tokensOf(snapshot("openai-codex", "codex-mini")).model).toBe(`${FAMILY_MARK.codex}  codex-mini h`);
  });

  test("leaves the model id whole for an unknown model", () => {
    expect(tokensOf(snapshot("opencode-go", "glm-5.3")).model).toBe("glm-5.3 h");
    expect(tokensOf(snapshot("anthropic", "claude-opus-5-5")).model).toBe("claude-opus-5-5 h");
  });

  test("keeps the mark and the 79-character cap on a long model id", () => {
    const model = tokensOf(snapshot("opencode-go", `deepseek-${"m".repeat(200)}`)).model;
    expect(model).toHaveLength(MAX_TOKEN);
    expect(model.startsWith(`${FAMILY_MARK.deepseek}  mmm`)).toBe(true);
  });

  test("leaves display_agent without a mark", () => {
    expect(metadataRequest("w1-2", snapshot("claude-bridge", "claude-opus-5-5"), 7).params.display_agent).toBe("pi · claude-opus-5-5 high");
  });
});

test("tokensOf leaves ctx null when there is no usage", () => {
  const snapshot: Snapshot = { model: "m", provider: "fake", thinking: "high", usage: undefined, elapsedMs: 0 };
  expect(tokensOf(snapshot).ctx).toBeNull();
});

test("metadataRequest sets the display agent and the three tokens under this extension's source, scoped to pi", () => {
  const snapshot: Snapshot = { model: "deepseek-v4-pro", provider: "fake", thinking: "high", usage: { tokens: 45_000, contextWindow: 1_000_000 }, elapsedMs: 65 * 60_000 };
  expect(metadataRequest("w1-2", snapshot, 7)).toEqual({
    id: `${SOURCE}:7`,
    method: "pane.report_metadata",
    params: {
      pane_id: "w1-2",
      source: SOURCE,
      agent: "pi",
      display_agent: "pi · deepseek-v4-pro high",
      tokens: { model: "deepseek-v4-pro h", ctx: "5%", elapsed: "1h05m" },
      seq: 7,
    },
  });
});

test("pi's own API is what install takes", () => {
  const takes = (pi: ExtensionAPI): Pi => pi;
  expect(typeof takes).toBe("function");
});

type ThinkingLevel = ReturnType<Pi["getThinkingLevel"]>;
type Handler = (event: unknown, ctx: Context) => void;

function installed(level: ThinkingLevel) {
  const state: { level: ThinkingLevel; now: number; ticking: (() => void) | undefined; stopped: number } = {
    level,
    now: 1_000_000,
    ticking: undefined,
    stopped: 0,
  };
  const handlers = new Map<string, Handler>();
  function on(event: string, handler: Handler): void {
    handlers.set(event, handler);
  }
  const pi: Pi = { on, getThinkingLevel: () => state.level };
  const clock: Clock = {
    now: () => state.now,
    every: (ms, tick) => {
      expect(ms).toBe(REFRESH_MS);
      state.ticking = tick;
      return () => {
        state.ticking = undefined;
        state.stopped += 1;
      };
    },
  };
  const sent: MetadataRequest[] = [];
  const retracted: Request[] = [];
  const isReport = (request: Request): request is MetadataRequest => request.params.tokens.model !== null;
  install(pi, "w1-2", (request) => (isReport(request) ? sent : retracted).push(request), clock);
  const ctx = (mode: ExtensionContext["mode"], model?: string, usage?: Usage, provider = "fake"): Context => ({
    mode,
    model: model === undefined ? undefined : { id: model, provider },
    getContextUsage: () => usage,
  });
  const fire = (event: string, c: Context): unknown => (handlers.get(event) ?? expect.unreachable(`no ${event} handler`))({}, c);
  const stop = () => fire("session_shutdown", ctx("tui"));
  return { state, sent, retracted, ctx, fire, stop };
}

describe("install", () => {
  test("reports at session start and on each model or thinking change, once per label", () => {
    const { state, sent, ctx, fire } = installed("high");

    fire("session_start", ctx("tui", "deepseek-v4-pro"));
    fire("model_select", ctx("tui", "deepseek-v4-pro"));
    fire("model_select", ctx("tui", "qwen3-coder"));
    state.level = "low";
    fire("thinking_level_select", ctx("tui", "qwen3-coder"));

    expect(sent.map((r) => r.params.display_agent)).toEqual([
      "pi · deepseek-v4-pro high",
      "pi · qwen3-coder high",
      "pi · qwen3-coder low",
    ]);
    expect(sent.map((r) => r.params.tokens.model)).toEqual(["deepseek-v4-pro h", "qwen3-coder h", "qwen3-coder l"]);
    expect(sent.every((r) => r.params.pane_id === "w1-2")).toBe(true);
    const seqs = sent.map((r) => r.params.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  test("refreshes the context after every turn", () => {
    const { sent, ctx, fire } = installed("high");
    fire("session_start", ctx("tui", "m", { tokens: null, contextWindow: 200_000 }));
    fire("turn_end", ctx("tui", "m", { tokens: 20_000, contextWindow: 200_000 }));
    fire("turn_end", ctx("tui", "m", { tokens: 20_000, contextWindow: 200_000 }));
    fire("turn_end", ctx("tui", "m", { tokens: 90_000, contextWindow: 200_000 }));
    expect(sent.map((r) => r.params.tokens.ctx)).toEqual(["?/200k", "20k/200k", "90k/200k"]);
  });

  test("refreshes the context when a compaction or a tree jump changes it between turns", () => {
    const { sent, ctx, fire } = installed("high");
    fire("session_start", ctx("tui", "m", { tokens: 180_000, contextWindow: 200_000 }));
    fire("session_compact", ctx("tui", "m", { tokens: 30_000, contextWindow: 200_000 }));
    fire("session_tree", ctx("tui", "m", { tokens: 120_000, contextWindow: 200_000 }));
    expect(sent.map((r) => r.params.tokens.ctx)).toEqual(["180k/200k", "30k/200k", "120k/200k"]);
  });

  test("a timer refreshes the elapsed time since session start, and stops on shutdown", () => {
    const { state, sent, ctx, fire, stop } = installed("high");
    fire("session_start", ctx("tui", "m"));
    const tick = () => (state.ticking ?? expect.unreachable("no timer running"))();

    state.now += REFRESH_MS;
    tick();
    state.now += REFRESH_MS;
    tick();
    state.now += 64 * 60_000;
    tick();
    expect(sent.map((r) => r.params.tokens.elapsed)).toEqual(["0m", "1m", "1h05m"]);

    stop();
    expect(state.ticking).toBeUndefined();
    expect(state.stopped).toBe(1);
  });

  test("a new session restarts the clock and replaces the timer", () => {
    const { state, sent, ctx, fire } = installed("high");
    fire("session_start", ctx("tui", "m"));
    state.now += 10 * 60_000;
    fire("turn_end", ctx("tui", "m"));
    fire("session_start", ctx("tui", "m"));
    expect(state.stopped).toBe(1);
    expect(state.ticking).toBeDefined();
    expect(sent.map((r) => r.params.tokens.elapsed)).toEqual(["0m", "10m", "0m"]);
  });

  test("shutdown retracts the reported tokens, so the next agent in the pane does not show them", async () => {
    const { sent, retracted, ctx, fire, stop } = installed("high");
    fire("session_start", ctx("tui", "m", { tokens: 20_000, contextWindow: 200_000 }));
    await stop();
    expect(retracted).toEqual([retractRequest("w1-2", (sent.at(-1)?.params.seq ?? 0) + 1)]);
    expect(retracted[0]?.params.tokens).toEqual({ model: null, ctx: null, elapsed: null });

    await stop();
    expect(retracted).toHaveLength(1);
  });

  test("a session started after shutdown reports again", async () => {
    const { sent, ctx, fire, stop } = installed("high");
    fire("session_start", ctx("tui", "m"));
    await stop();
    fire("session_start", ctx("tui", "m"));
    expect(sent.map((r) => r.params.display_agent)).toEqual(["pi · m high", "pi · m high"]);
  });

  test("shutdown retracts nothing when nothing was reported", async () => {
    const { retracted, ctx, fire, stop } = installed("high");
    fire("session_start", ctx("print", "m"));
    await stop();
    expect(retracted).toEqual([]);
  });

  test("reports nothing and starts no timer in print, json or RPC mode", () => {
    const { state, sent, ctx, fire } = installed("high");
    for (const mode of ["print", "json", "rpc"] as const) {
      fire("session_start", ctx(mode, "m"));
      fire("model_select", ctx(mode, "n"));
      fire("thinking_level_select", ctx(mode, "n"));
      fire("turn_end", ctx(mode, "n"));
    }
    expect(sent).toEqual([]);
    expect(state.ticking).toBeUndefined();
  });

  test("reports nothing until a model is selected", () => {
    const { sent, ctx, fire } = installed("off");
    fire("session_start", ctx("tui"));
    expect(sent).toEqual([]);
    fire("model_select", ctx("tui", "m"));
    expect(sent.map((r) => r.params.display_agent)).toEqual(["pi · m off"]);
  });

  test("leads tokens.model with the family mark of the selected model", () => {
    const session = installed("high");
    session.fire("session_start", session.ctx("tui", "claude-opus-5-5", undefined, "claude-bridge"));
    session.fire("model_select", session.ctx("tui", "gpt-6-luna", undefined, "openai-codex"));
    session.fire("model_select", session.ctx("tui", "glm-5.3", undefined, "opencode-go"));
    expect(session.sent.map((r) => r.params.tokens.model)).toEqual([
      `${FAMILY_MARK.claude}  opus-5-5 h`,
      `${FAMILY_MARK.codex}  6-luna h`,
      "glm-5.3 h",
    ]);
  });
});

describe("session replacement", () => {
  const staleAfterReplacement =
    "This extension ctx is stale after session replacement or reload. Do not use a captured pi or command ctx after ctx.newSession(), ctx.fork(), ctx.switchSession(), or ctx.reload().";

  function replaceable(inner: Context): { current: Context; replace: () => void } {
    let stale = false;
    const fail = (): never => {
      throw new Error(staleAfterReplacement);
    };
    return {
      current: {
        get mode() {
          if (stale) fail();
          return inner.mode;
        },
        get model() {
          if (stale) fail();
          return inner.model;
        },
        getContextUsage: () => {
          if (stale) fail();
          return inner.getContextUsage();
        },
      },
      replace: () => {
        stale = true;
      },
    };
  }

  test("a tick after a replacement between turn_end and settle reports the handler's snapshot", () => {
    const { state, sent, ctx, fire } = installed("high");
    const start = replaceable(ctx("tui", "m"));
    const turn = replaceable(ctx("tui", "m", { tokens: 20_000, contextWindow: 200_000 }));
    fire("session_start", start.current);
    fire("turn_end", turn.current);
    turn.replace();
    state.now += 2 * REFRESH_MS;
    const tick = state.ticking ?? expect.unreachable("no timer running");
    expect(() => tick()).not.toThrow();
    expect(sent.map((r) => r.params.tokens.ctx)).toEqual([null, "20k/200k", "20k/200k"]);
    expect(sent.map((r) => r.params.display_agent)).toEqual(["pi · m high", "pi · m high", "pi · m high"]);
  });
});

describe("hcTerminalId", () => {
  test("finds the Herdr App terminal id", () => {
    expect(hcTerminalId({ HC_TERMINAL_ID: "t4c" })).toBe("t4c");
  });

  test("is absent without an id or with an empty one", () => {
    expect(hcTerminalId({})).toBeUndefined();
    expect(hcTerminalId({ HC_TERMINAL_ID: "" })).toBeUndefined();
    expect(hcTerminalId({ HC_TERMINAL_ID: undefined })).toBeUndefined();
  });
});

describe("modelLabel", () => {
  test("joins provider and model id with a slash", () => {
    expect(modelLabel({ provider: "claude-bridge", id: "claude-opus-5-5" })).toBe("claude-bridge/claude-opus-5-5");
  });

  test("keeps a slash inside the model id whole", () => {
    expect(modelLabel({ provider: "openrouter", id: "meta/muse-spark-1.3" })).toBe("openrouter/meta/muse-spark-1.3");
  });

  test("is absent without a model or without a model id", () => {
    expect(modelLabel(undefined)).toBeUndefined();
    expect(modelLabel({ provider: "fake", id: "" })).toBeUndefined();
  });
});

describe("hcLabelArgs", () => {
  test("sets pi.model through hc label on the terminal", () => {
    expect(hcLabelArgs("t4c", "claude-bridge/claude-opus-5-5")).toEqual(["label", "t4c", `${MODEL_LABEL_KEY}=claude-bridge/claude-opus-5-5`]);
  });

  test("removes pi.model with an empty value", () => {
    expect(hcLabelArgs("t4c", "")).toEqual(["label", "t4c", `${MODEL_LABEL_KEY}=`]);
  });
});

type LabelHandler = (event: unknown, ctx: Context) => void;

function installedLabel() {
  const handlers = new Map<string, LabelHandler>();
  function on(event: string, handler: LabelHandler): void {
    handlers.set(event, handler);
  }
  const pi: Pi = { on, getThinkingLevel: () => "high" };
  const calls: string[] = [];
  installHcLabel(pi, "t4c", (value) => {
    calls.push(value);
  });
  const ctx = (mode: ExtensionContext["mode"], model?: { provider: string; id: string }): Context => ({
    mode,
    model,
    getContextUsage: () => undefined,
  });
  const fire = (event: string, c: Context): unknown => (handlers.get(event) ?? expect.unreachable(`no ${event} handler`))({}, c);
  const stop = (): unknown => fire("session_shutdown", ctx("tui"));
  return { calls, ctx, fire, stop };
}

describe("installHcLabel", () => {
  test("sets the label at session start and on a model change", () => {
    const session = installedLabel();
    session.fire("session_start", session.ctx("tui", { provider: "claude-bridge", id: "claude-opus-5-5" }));
    session.fire("model_select", session.ctx("tui", { provider: "openrouter", id: "meta/muse-spark-1.3" }));
    expect(session.calls).toEqual(["claude-bridge/claude-opus-5-5", "openrouter/meta/muse-spark-1.3"]);
  });

  test("does not call hc again when the model value is unchanged", () => {
    const session = installedLabel();
    session.fire("session_start", session.ctx("tui", { provider: "fake", id: "m" }));
    session.fire("model_select", session.ctx("tui", { provider: "fake", id: "m" }));
    session.fire("turn_end", session.ctx("tui", { provider: "fake", id: "m" }));
    session.fire("session_compact", session.ctx("tui", { provider: "fake", id: "m" }));
    session.fire("session_tree", session.ctx("tui", { provider: "fake", id: "m" }));
    expect(session.calls).toEqual(["fake/m"]);
  });

  test("does not call hc again when only the thinking level changes", () => {
    const session = installedLabel();
    session.fire("session_start", session.ctx("tui", { provider: "fake", id: "m" }));
    session.fire("thinking_level_select", session.ctx("tui", { provider: "fake", id: "m" }));
    expect(session.calls).toEqual(["fake/m"]);
  });

  test("removes the label on shutdown", async () => {
    const session = installedLabel();
    session.fire("session_start", session.ctx("tui", { provider: "fake", id: "m" }));
    await session.stop();
    expect(session.calls).toEqual(["fake/m", ""]);
  });

  test("does not remove a label on shutdown when none was set", async () => {
    const session = installedLabel();
    await session.stop();
    expect(session.calls).toEqual([]);
  });

  test("sets nothing in print, json or RPC mode", () => {
    const session = installedLabel();
    for (const mode of ["print", "json", "rpc"] as const) {
      session.fire("session_start", session.ctx(mode, { provider: "fake", id: "m" }));
      session.fire("model_select", session.ctx(mode, { provider: "fake", id: "n" }));
    }
    expect(session.calls).toEqual([]);
  });

  test("sets nothing until a model is selected", () => {
    const session = installedLabel();
    session.fire("session_start", session.ctx("tui", undefined));
    expect(session.calls).toEqual([]);
    session.fire("model_select", session.ctx("tui", { provider: "fake", id: "m" }));
    expect(session.calls).toEqual(["fake/m"]);
  });

  test("a throwing hc never breaks the session", async () => {
    const handlers = new Map<string, LabelHandler>();
    function on(event: string, handler: LabelHandler): void {
      handlers.set(event, handler);
    }
    const pi: Pi = { on, getThinkingLevel: () => "high" };
    installHcLabel(pi, "t4c", () => {
      throw new Error("hc missing");
    });
    const ctx: Context = { mode: "tui", model: { provider: "fake", id: "m" }, getContextUsage: () => undefined };
    expect(() => handlers.get("session_start")?.({}, ctx)).not.toThrow();
    await Promise.resolve(handlers.get("session_shutdown")?.({}, ctx));
  });
});
