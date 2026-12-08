import * as BunCrypto from "@effect/platform-bun/BunCrypto";
import { Cause, Effect, Exit } from "effect";
import { main, platform } from "../platform/platform";
import { alertsCommand } from "./alerts";
import { exportCommand, reportCommand } from "./account-report";
import { healthCommand, heartbeatCommand } from "./health";
import { refreshCommand } from "./refresh";
import { sessionCommand } from "./session-launch";
import { statusCommand } from "./status";
import { verifyCommand } from "./verify";
import { referenceCommand } from "./trusted-reference";

const usage = "Usage: skills verify --json --checkout DIR --revision COMMIT [--manifest FILE]\n       skills report [--blocked update_refused_dirty]\n       skills export --json\n       skills refresh\n       skills status --json\n       skills alerts --jsonl --after CURSOR\n       skills health --json [--record]\n       skills heartbeat --json\n       skills reference --json --scope MACHINE/ENVIRONMENT/ACCOUNT/INSTALL\n       skills session run --profile ID -- COMMAND [ARG ...]\n       skills session retire LAUNCH_ID";

const exact = (args: readonly string[], ...expected: readonly string[]) =>
  args.length === expected.length && expected.every((value, index) => args[index] === value);

const verification = Effect.fnUntraced(function* (command: string | undefined, args: readonly string[]) {
  if (command === "verify") {
    const flags = args.filter((arg) => arg !== "--json");
    if (flags.length === args.length - 1) return yield* verifyCommand(flags);
  }
  const scope = args[2];
  if (command === "reference" && scope !== undefined && exact(args, "--json", "--scope", scope)) return yield* referenceCommand(scope);
  return false;
});

const reportInvocation = (args: readonly string[]) => {
  if (exact(args)) return reportCommand();
  return exact(args, "--blocked", "update_refused_dirty") ? reportCommand("update_refused_dirty") : null;
};

const healthInvocation = (args: readonly string[]) => {
  if (exact(args, "--json")) return healthCommand(false);
  return exact(args, "--json", "--record") ? healthCommand(true) : null;
};

const monitoring = (command: string, args: readonly string[]) => {
  switch (command) {
    case "report": return reportInvocation(args);
    case "export": return exact(args, "--json") ? exportCommand : null;
    case "refresh": return exact(args) ? refreshCommand : null;
    case "status": return exact(args, "--json") ? statusCommand : null;
    case "alerts":
      return args[2] !== undefined && exact(args, "--jsonl", "--after", args[2]) ? alertsCommand(args[2]) : null;
    case "health": return healthInvocation(args);
    case "heartbeat": return exact(args, "--json") ? heartbeatCommand : null;
    default: return null;
  }
};

const cli = Effect.gen(function* () {
  const [command, ...args] = process.argv.slice(2);
  if (command === "--help" && exact(args)) {
    console.log(usage);
    return;
  }
  if (yield* verification(command, args)) return;
  const program = monitoring(command ?? "", args);
  if (program !== null) {
    yield* program;
    return;
  }
  console.error(usage);
  process.exitCode = 2;
});

if (import.meta.main) {
  if (process.argv[2] === "session") {
    const exit = await Effect.runPromiseExit(sessionCommand(process.argv.slice(3)).pipe(Effect.provide(platform)));
    if (Exit.isFailure(exit)) {
      console.error(Cause.pretty(exit.cause));
      process.exitCode = 1;
    }
  } else {
    main(cli.pipe(Effect.provide(BunCrypto.layerDigest)));
  }
}
