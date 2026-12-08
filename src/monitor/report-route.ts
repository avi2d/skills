import { Effect, Option } from "effect";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";
import type { Fleet } from "./monitor-config";
import { captureWithin } from "./monitor-process";
import { textAt } from "./read-files";
import { parseReport, REPORT_LIMIT, scopeKey } from "./report-data";

type Enrollment = Extract<Fleet["accounts"][number], { route: object }>;

export const remoteRead = (host: string, command: string, limit: number): Effect.Effect<Option.Option<string>, never, ChildProcessSpawner.ChildProcessSpawner> => captureWithin(ChildProcess.make("ssh", [
  "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ClearAllForwardings=yes",
  "-o", "ForwardAgent=no", "-o", "PermitLocalCommand=no", "-o", "RequestTTY=no",
  "-o", "IdentityAgent=none", "-o", "IdentitiesOnly=yes", "-o", "PreferredAuthentications=publickey",
  "-o", "UpdateHostKeys=no", "-o", "ConnectionAttempts=1", "-o", "ConnectTimeout=5",
  "--", host, command,
], { stdin: "ignore", stderr: "ignore", forceKillAfter: "1 second" }), limit, 10).pipe(
  Effect.map(Option.map(({ code, stdout }) => code === 0 ? Option.some(stdout) : Option.none())),
  Effect.map(Option.flatten),
);

export const fetchReport = Effect.fnUntraced(function* ({ scope, route }: Enrollment) {
  const text = yield* route.kind === "file"
    ? textAt(route.path, REPORT_LIMIT).pipe(Effect.option, Effect.timeoutOption("5 seconds"), Effect.map(Option.flatten))
    : remoteRead(route.host, "skills export --json", REPORT_LIMIT);
  if (Option.isNone(text)) return { kind: "rejected", reason: "route_unavailable" } as const;
  const found = yield* parseReport(text.value).pipe(Effect.option);
  if (Option.isNone(found)) return { kind: "rejected", reason: "invalid_report" } as const;
  if (scopeKey(found.value.scope) !== scopeKey(scope)) return { kind: "rejected", reason: "identity_mismatch" } as const;
  return { kind: "received", report: found.value } as const;
});
