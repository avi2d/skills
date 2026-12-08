import { Effect, Option } from "effect";
import { MalformedRecord } from "../platform/failures";
import { attempt, unlessAbsent } from "../platform/files";
import { accountConfig, stateDir } from "./monitor-config";
import { realPath, textAt } from "./read-files";
import { parseReport, REPORT_LIMIT, scopeKey, type Report } from "./report-data";
import { begin, privateState } from "./state-db";
import { verify } from "./verify";

const exportFile = (dir: string) => `${dir}/account-report.json`;

const replaceExport = Effect.fnUntraced(function* (file: string, report: Report) {
  const body = JSON.stringify(report);
  if (new TextEncoder().encode(body).length > REPORT_LIMIT) {
    return yield* new MalformedRecord({ message: "The Skills report exceeds its size limit." });
  }
  const temp = `${file}.${crypto.randomUUID()}`;
  yield* attempt(temp, (fs) => fs.writeFileString(temp, `${body}\n`, { mode: 0o600, flag: "wx" })).pipe(
    Effect.andThen(attempt(file, (fs) => fs.rename(temp, file))),
    Effect.ensuring(attempt(temp, (fs) => fs.remove(temp, { force: true })).pipe(Effect.orDie)),
  );
});

const report = Effect.gen(function* () {
  const config = yield* accountConfig;
  const dir = yield* privateState;
  const lock = yield* begin(`${dir}/report-writer.sqlite`);
  if (lock === null) return;
  const file = exportFile(dir);
  const existing = yield* unlessAbsent(textAt(file, REPORT_LIMIT));
  const previous = Option.isSome(existing) ? yield* parseReport(existing.value) : null;
  const facts = yield* verify(config.checkout, config.revision, config.manifest);
  const sameScope = previous !== null && scopeKey(previous.scope) === scopeKey(config.scope);
  if (sameScope && Date.parse(facts.checkedAt) <= Date.parse(previous.facts.checkedAt)) {
    return yield* new MalformedRecord({ message: "The report clock did not advance." });
  }
  yield* replaceExport(file, {
    version: "skills.report.v1",
    scope: config.scope,
    epoch: sameScope ? previous.epoch : crypto.randomUUID().replaceAll("-", ""),
    sequence: sameScope ? previous.sequence + 1 : 1,
    facts,
  });
});

export const reportCommand = Effect.scoped(report);

export const exportCommand = Effect.gen(function* () {
  const dir = yield* stateDir;
  const file = yield* realPath(exportFile(dir));
  if (Option.isNone(file)) return yield* new MalformedRecord({ message: "No Skills report exists. Run skills report." });
  const data = yield* parseReport(yield* textAt(file.value, REPORT_LIMIT));
  console.log(JSON.stringify(data));
});
