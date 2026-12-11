import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

export type Env = Readonly<Record<string, string | undefined>>;

export type ModelRef = { readonly provider: string; readonly id: string };

export type ThinkingLevel = ReturnType<ExtensionAPI["getThinkingLevel"]>;

export type Usage = { readonly tokens: number | null; readonly contextWindow: number };

export type Context = {
  readonly mode: ExtensionContext["mode"];
  readonly model: ModelRef | undefined;
  getContextUsage(): Usage | undefined;
};

export type Handler = (event: unknown, ctx: Context) => void;

export type Pi = {
  on(event: "session_start", handler: Handler): unknown;
  on(event: "model_select", handler: Handler): unknown;
  on(event: "thinking_level_select", handler: Handler): unknown;
  on(event: "turn_end", handler: Handler): unknown;
  on(event: "session_compact", handler: Handler): unknown;
  on(event: "session_tree", handler: Handler): unknown;
  on(event: "session_shutdown", handler: () => Promise<void>): unknown;
  getThinkingLevel(): ThinkingLevel;
};
