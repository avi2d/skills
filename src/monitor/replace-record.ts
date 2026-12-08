import { Effect } from "effect";
import { attempt } from "../platform/files";

export const replaceRecord = Effect.fnUntraced(function* (file: string, body: string) {
  const temp = `${file}.${crypto.randomUUID()}`;
  yield* attempt(temp, (fs) => fs.writeFileString(temp, `${body}\n`, { mode: 0o600, flag: "wx" })).pipe(
    Effect.andThen(attempt(file, (fs) => fs.rename(temp, file))),
    Effect.ensuring(attempt(temp, (fs) => fs.remove(temp, { force: true })).pipe(Effect.orDie)),
  );
});
