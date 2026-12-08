import { Effect, Option, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { MalformedRecord } from "../platform/failures";

const capture = Effect.fnUntraced(function* (command: ChildProcess.Command, limit: number) {
  const handle = yield* (yield* ChildProcessSpawner.ChildProcessSpawner).spawn(command);
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let bytes = 0;
  yield* Stream.runForEach(handle.stdout, (chunk) => {
    bytes += chunk.byteLength;
    if (bytes > limit) return Effect.fail(new MalformedRecord({ message: "Skills command output exceeded its size limit." }));
    parts.push(decoder.decode(chunk, { stream: true }));
    return Effect.void;
  });
  parts.push(decoder.decode());
  return { stdout: parts.join(""), code: yield* handle.exitCode };
});

export const captureWithin = (command: ChildProcess.Command, limit: number, seconds: number): Effect.Effect<Option.Option<{ stdout: string; code: number }>, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.scoped(capture(command, limit)).pipe(Effect.option, Effect.timeoutOption(seconds * 1000), Effect.map(Option.flatten));
