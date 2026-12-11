import * as BunChildProcessSpawner from "@effect/platform-bun/BunChildProcessSpawner";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import { Cause, Effect, Layer } from "effect";

export const platform = BunChildProcessSpawner.layer.pipe(Layer.provideMerge(Layer.merge(BunFileSystem.layer, BunPath.layer)));

export type Platform = Layer.Success<typeof platform>;

// runMain's own report goes through the logger, which writes to stdout, where a script's output is its answer.
const reported = <A, E, R>(program: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.tapCause(program, (cause) =>
    Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.sync(() => console.error(reportOf(cause))));

const expectedLine = (reason: Cause.Reason<unknown>): string | undefined =>
  Cause.isFailReason(reason) && reason.error instanceof Error ? `${reason.error.name}: ${reason.error.message}` : undefined;

const reportOf = (cause: Cause.Cause<unknown>): string => {
  const lines = cause.reasons.map(expectedLine);
  return lines.every((line) => line !== undefined) ? lines.join("\n") : Cause.pretty(cause);
};

export const main = <A, E>(program: Effect.Effect<A, E, Platform>): void =>
  program.pipe(reported, Effect.provide(platform), BunRuntime.runMain({ disableErrorReporting: true }));
