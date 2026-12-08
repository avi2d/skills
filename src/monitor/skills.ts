import * as BunCrypto from "@effect/platform-bun/BunCrypto";
import { Effect } from "effect";
import { main } from "../platform/platform";
import { verifyCommand } from "./verify";

const usage = "Usage: skills verify --json --checkout DIR --revision COMMIT [--manifest FILE]";

const cli = Effect.gen(function* () {
  const [command, ...args] = process.argv.slice(2);
  if (command === "--help" && args.length === 0) {
    console.log(usage);
    return;
  }
  const flags = args.filter((arg) => arg !== "--json");
  if (command === "verify" && flags.length === args.length - 1 && (yield* verifyCommand(flags))) return;
  console.error(usage);
  process.exitCode = 2;
});

if (import.meta.main) main(cli.pipe(Effect.provide(BunCrypto.layerDigest)));
