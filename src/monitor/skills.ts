import * as BunCrypto from "@effect/platform-bun/BunCrypto";
import { Effect } from "effect";
import { main } from "../platform/platform";
import { exportCommand, reportCommand } from "./account-report";
import { refreshCommand, statusCommand } from "./refresh";
import { verifyCommand } from "./verify";
import { referenceCommand } from "./trusted-reference";

const usage = "Usage: skills verify --json --checkout DIR --revision COMMIT [--manifest FILE]\n       skills report\n       skills export --json\n       skills refresh\n       skills status --json\n       skills reference --json --scope MACHINE/ENVIRONMENT/ACCOUNT/INSTALL";

const cli = Effect.gen(function* () {
  const [command, ...args] = process.argv.slice(2);
  if (command === "--help" && args.length === 0) {
    console.log(usage);
    return;
  }
  const flags = args.filter((arg) => arg !== "--json");
  if (command === "verify" && flags.length === args.length - 1 && (yield* verifyCommand(flags))) return;
  if (command === "reference" && args.length === 3 && args[0] === "--json" && args[1] === "--scope" && args[2] !== undefined && (yield* referenceCommand(args[2]))) return;
  if (command === "report" && args.length === 0) return yield* reportCommand;
  if (command === "export" && args.length === 1 && args[0] === "--json") return yield* exportCommand;
  if (command === "refresh" && args.length === 0) return yield* refreshCommand;
  if (command === "status" && args.length === 1 && args[0] === "--json") return yield* statusCommand;
  console.error(usage);
  process.exitCode = 2;
});

if (import.meta.main) main(cli.pipe(Effect.provide(BunCrypto.layerDigest)));
