import { convertToLlm, serializeConversation } from "@earendil-works/pi-coding-agent";
import { contentText, uuidv7, type AssistantMessage, type Usage } from "@earendil-works/pi-ai";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { SessionBeforeCompactEvent, SessionBeforeCompactResult } from "@earendil-works/pi-coding-agent";

import type {
  Context,
  FileOps,
  Pi,
  SessionModel,
  SummaryModel,
  SummaryRegistry,
} from "./haiku-compaction/file-ops";
import { hasRequiredHeadings, HISTORY_SUMMARY_HEADINGS, historyPromptOf, isHistorySummary, isTurnPrefixSummary, SUMMARIZATION_SYSTEM_PROMPT, TURN_PREFIX_SUMMARY_HEADINGS, turnPrefixPromptOf } from "./haiku-compaction/prompts";
import { historyConversationOf } from "./haiku-compaction/tool-output";

export { hasRequiredHeadings, HISTORY_SUMMARY_HEADINGS, historyPromptOf, isHistorySummary, isTurnPrefixSummary, SUMMARIZATION_SYSTEM_PROMPT, TURN_PREFIX_SUMMARY_HEADINGS, turnPrefixPromptOf } from "./haiku-compaction/prompts";
export { historyConversationOf } from "./haiku-compaction/tool-output";

export type {
  Context,
  FileOps,
  Pi,
  SessionModel,
  SummaryModel,
  SummaryOptions,
  SummaryRegistry,
  SummaryRequest,
} from "./haiku-compaction/file-ops";

export function fileListsOf(ops: FileOps): { readFiles: string[]; modifiedFiles: string[] } {
  const modified = new Set([...ops.edited, ...ops.written]);
  return { readFiles: [...ops.read].filter((file) => !modified.has(file)).sort(), modifiedFiles: [...modified].sort() };
}

function fileSectionOf(tag: string, files: readonly string[]): string[] {
  if (files.length === 0) return [];
  return [`<${tag}>\n${files.join("\n")}\n</${tag}>`];
}

export function withFileOps(summary: string, ops: FileOps): string {
  const { readFiles, modifiedFiles } = fileListsOf(ops);
  const sections = [...fileSectionOf("read-files", readFiles), ...fileSectionOf("modified-files", modifiedFiles)];
  if (sections.length === 0) return summary;
  return `${summary}\n\n${sections.join("\n\n")}`;
}

function stringsInto(target: Set<string>, value: unknown): void {
  if (!Array.isArray(value)) return;
  for (const item of value) if (typeof item === "string") target.add(item);
}

function cumulativeFileOps(ops: FileOps, branchEntries: SessionBeforeCompactEvent["branchEntries"]): {
  readonly read: Set<string>;
  readonly edited: Set<string>;
  readonly written: Set<string>;
} {
  const read = new Set(ops.read);
  const edited = new Set(ops.edited);
  const written = new Set(ops.written);
  for (const entry of branchEntries) {
    if (entry.type !== "compaction" || !entry.fromHook) continue;
    const details: unknown = entry.details;
    if (typeof details !== "object" || details === null) continue;
    stringsInto(read, Reflect.get(details, "readFiles"));
    stringsInto(edited, Reflect.get(details, "modifiedFiles"));
  }
  return { read, edited, written };
}

export const HAIKU_PROVIDER = "claude-bridge";
export const HAIKU_MODEL = "claude-haiku-5-5";

export const MUSE_FAMILY = { provider: "opencode-go", idPrefix: "muse-spark" } as const;

export function isMuseSession(model: SessionModel | undefined): boolean {
  if (typeof model?.provider !== "string") return false;
  const id: unknown = model.id;
  return model.provider === MUSE_FAMILY.provider && typeof id === "string" && id.startsWith(MUSE_FAMILY.idPrefix);
}

export function haikuCompactionEnabled(settings: unknown): boolean {
  if (typeof settings !== "object" || settings === null) return true;
  const section: unknown = Reflect.get(settings, "haikuCompaction");
  if (typeof section !== "object" || section === null) return true;
  return Reflect.get(section, "enabled") !== false;
}

export const NO_PRIOR_HISTORY = "No prior history.";

export function mergeSplitSummary(history: string, turnPrefix: string): string {
  return `${history}\n\n---\n\n**Turn Context (split turn):**\n\n${turnPrefix}`;
}

export const SUMMARY_MAX_TOKENS = 4000;

export function historyBudget(reserveTokens: number, maxTokens: number): number {
  return Math.min(Math.floor(0.8 * reserveTokens), maxTokens > 0 ? maxTokens : Number.POSITIVE_INFINITY);
}

export function turnPrefixBudget(reserveTokens: number, maxTokens: number): number {
  return Math.min(Math.floor(0.5 * reserveTokens), maxTokens > 0 ? maxTokens : Number.POSITIVE_INFINITY);
}

export function combineUsage(first: Usage, second: Usage): Usage {
  return {
    input: first.input + second.input,
    output: first.output + second.output,
    cacheRead: first.cacheRead + second.cacheRead,
    cacheWrite: first.cacheWrite + second.cacheWrite,
    ...(first.cacheWrite1h !== undefined || second.cacheWrite1h !== undefined
      ? { cacheWrite1h: (first.cacheWrite1h ?? 0) + (second.cacheWrite1h ?? 0) }
      : {}),
    ...(first.reasoning !== undefined || second.reasoning !== undefined
      ? { reasoning: (first.reasoning ?? 0) + (second.reasoning ?? 0) }
      : {}),
    totalTokens: first.totalTokens + second.totalTokens,
    cost: {
      input: first.cost.input + second.cost.input,
      output: first.cost.output + second.cost.output,
      cacheRead: first.cost.cacheRead + second.cost.cacheRead,
      cacheWrite: first.cost.cacheWrite + second.cost.cacheWrite,
      total: first.cost.total + second.cost.total,
    },
  };
}

export function summaryTextOf(response: AssistantMessage, requiredHeadings?: readonly string[]): string | undefined {
  if (response.stopReason === "error" || response.stopReason === "length") return undefined;
  if (response.content.some((block) => block.type === "toolCall")) return undefined;
  const text = contentText(response.content);
  if (text.trim() === "") return undefined;
  const shaped =
    requiredHeadings !== undefined
      ? hasRequiredHeadings(text, requiredHeadings)
      : isHistorySummary(text) || isTurnPrefixSummary(text);
  return shaped ? text : undefined;
}

export function conversationOf(messages: readonly AgentMessage[]): string {
  return serializeConversation(convertToLlm([...messages]));
}

export function isCompactEvent(event: unknown): event is SessionBeforeCompactEvent {
  return typeof event === "object" && event !== null && Reflect.get(event, "type") === "session_before_compact";
}

export async function summarize(
  registry: SummaryRegistry,
  model: SummaryModel,
  prompt: string,
  maxTokens: number,
  signal: AbortSignal,
  requiredHeadings: readonly string[] = HISTORY_SUMMARY_HEADINGS,
): Promise<{ text: string; usage: Usage } | undefined> {
  try {
    const response = await registry.complete(
      model,
      {
        systemPrompt: SUMMARIZATION_SYSTEM_PROMPT,
        messages: [{ role: "user", content: [{ type: "text", text: prompt }], timestamp: Date.now() }],
      },
      { maxTokens, signal, cacheRetention: "none", sessionId: uuidv7() },
    );
    const text = summaryTextOf(response, requiredHeadings);
    return text === undefined ? undefined : { text, usage: response.usage };
  } catch {
    return undefined;
  }
}

type Preparation = SessionBeforeCompactEvent["preparation"];

async function summarizeHistory(
  registry: SummaryRegistry,
  haiku: SummaryModel,
  preparation: Preparation,
  customInstructions: string | undefined,
  signal: AbortSignal,
  keepUrls: boolean,
): Promise<{ text: string; usage: Usage } | undefined> {
  const done = await summarize(
    registry,
    haiku,
    historyPromptOf(historyConversationOf(preparation.messagesToSummarize), preparation.previousSummary, customInstructions, keepUrls),
    Math.min(historyBudget(preparation.settings.reserveTokens, haiku.maxTokens), SUMMARY_MAX_TOKENS),
    signal,
    HISTORY_SUMMARY_HEADINGS,
  );
  if (!done || signal.aborted) return undefined;
  return done;
}

function resultOf(summary: string, usage: Usage, preparation: Preparation): SessionBeforeCompactResult {
  return {
    compaction: {
      summary: withFileOps(summary, preparation.fileOps),
      firstKeptEntryId: preparation.firstKeptEntryId,
      tokensBefore: preparation.tokensBefore,
      usage,
      details: fileListsOf(preparation.fileOps),
    },
  };
}

async function summarizeSplitTurn(
  registry: SummaryRegistry,
  haiku: SummaryModel,
  preparation: Preparation,
  customInstructions: string | undefined,
  signal: AbortSignal,
  keepUrls: boolean,
): Promise<SessionBeforeCompactResult | undefined> {
  let history = preparation.previousSummary ?? NO_PRIOR_HISTORY;
  let historyUsage: Usage | undefined;
  if (preparation.messagesToSummarize.length > 0) {
    const done = await summarizeHistory(registry, haiku, preparation, customInstructions, signal, keepUrls);
    if (!done) return undefined;
    history = done.text;
    historyUsage = done.usage;
  }
  const prefix = await summarize(
    registry,
    haiku,
    turnPrefixPromptOf(conversationOf(preparation.turnPrefixMessages), keepUrls),
    Math.min(turnPrefixBudget(preparation.settings.reserveTokens, haiku.maxTokens), SUMMARY_MAX_TOKENS),
    signal,
    TURN_PREFIX_SUMMARY_HEADINGS,
  );
  if (!prefix || signal.aborted) return undefined;
  const usage = historyUsage ? combineUsage(historyUsage, prefix.usage) : prefix.usage;
  return resultOf(mergeSplitSummary(history, prefix.text), usage, preparation);
}

export async function summarizeSession(
  event: SessionBeforeCompactEvent,
  ctx: Context,
  enabled: boolean,
): Promise<SessionBeforeCompactResult | undefined> {
  if (!enabled) return undefined;
  const haiku = ctx.modelRegistry.find(HAIKU_PROVIDER, HAIKU_MODEL);
  if (!haiku || event.signal.aborted) return undefined;
  const preparation = {
    ...event.preparation,
    fileOps: cumulativeFileOps(event.preparation.fileOps, event.branchEntries),
  };
  const keepUrls = isMuseSession(ctx.model);
  if (preparation.isSplitTurn && preparation.turnPrefixMessages.length > 0) {
    return summarizeSplitTurn(ctx.modelRegistry, haiku, preparation, event.customInstructions, event.signal, keepUrls);
  }
  const done = await summarizeHistory(ctx.modelRegistry, haiku, preparation, event.customInstructions, event.signal, keepUrls);
  return done ? resultOf(done.text, done.usage, preparation) : undefined;
}

export default function (pi: Pi): void {
  pi.on("session_before_compact", (event, ctx) => {
    if (!isCompactEvent(event)) return Promise.resolve(undefined);
    return summarizeSession(event, ctx, haikuCompactionEnabled(pi.getSettings()));
  });
}



