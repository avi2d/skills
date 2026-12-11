import { Effect } from "effect";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import type { ClassifierResult } from "@earendil-works/pi-ai";
import { DEFAULT_RULE, idOf, providerOf, type DispatchMap } from "./schemas";

export type Reading =
  | { readonly kind: "answered"; readonly choice: string; readonly confidence: number; readonly probabilities: Readonly<Record<string, number>> }
  | { readonly kind: "unavailable"; readonly reason: string };

type Candidate = { readonly rule: string; readonly probability: number };

export type RuleChoice =
  | { readonly by: "jev"; readonly rule: string; readonly confidence: number }
  | { readonly by: "agent"; readonly reason: string; readonly candidates: readonly Candidate[] };

export type Classify = (map: DispatchMap, task: string) => Effect.Effect<Reading>;

const ANSWER_WITHIN = "20 seconds";
const SHOWN_CANDIDATES = 3;

const unavailable = (reason: string): Reading => ({ kind: "unavailable", reason });

export const chooseRule = (map: DispatchMap, reading: Reading): RuleChoice => {
  if (reading.kind === "unavailable") return { by: "agent", reason: `Jev unavailable: ${reading.reason}`, candidates: [] };
  const labels = new Set([...map.rules.map(({ id }) => id), DEFAULT_RULE]);
  const candidates = Object.entries(reading.probabilities)
    .filter(([rule]) => labels.has(rule))
    .map(([rule, probability]) => ({ rule, probability }))
    .toSorted((a, b) => b.probability - a.probability)
    .slice(0, SHOWN_CANDIDATES);
  if (!labels.has(reading.choice)) return { by: "agent", reason: `Jev answered "${reading.choice}", which names no rule`, candidates };
  if (reading.confidence < map.classifier.threshold) {
    return { by: "agent", reason: `Jev's confidence ${reading.confidence} is below ${map.classifier.threshold}`, candidates };
  }
  return { by: "jev", rule: reading.choice, confidence: reading.confidence };
};

const readingOf = (result: ClassifierResult): Reading => {
  if (result.stopReason !== "stop") return unavailable(result.errorMessage ?? `stopped with ${result.stopReason}`);
  const answer = result.answers["rule"];
  if (answer?.type !== "choice") return unavailable("the answer holds no choice");
  return { kind: "answered", choice: answer.choice, confidence: answer.confidence, probabilities: answer.probabilities };
};

export const jevClassify: Classify = (map, task) => {
  const models = builtinModels();
  const model = models.getModelOfType("classifier", providerOf(map.classifier.model), idOf(map.classifier.model));
  if (model === undefined) return Effect.succeed(unavailable(`pi-ai has no classifier ${map.classifier.model}`));
  const criteria = Object.fromEntries<string>([
    ...map.rules.map(({ id, when }): [string, string] => [id, when]),
    [DEFAULT_RULE, "No rule above fits the task."],
  ]);
  const question = {
    type: "choice" as const,
    instructions: "Which rule fits this software task? When several fit, pick the one listed first.",
    criteria,
  };
  return Effect.tryPromise({
    try: (signal) => models.classify(model, { state: { task }, questions: { rule: question } }, { signal }),
    catch: (error) => unavailable(String(error)),
  }).pipe(
    Effect.map(readingOf),
    Effect.timeoutOrElse({ duration: ANSWER_WITHIN, orElse: () => Effect.succeed(unavailable(`no answer within ${ANSWER_WITHIN}`)) }),
    Effect.catch((failed) => Effect.succeed(failed)),
  );
};
