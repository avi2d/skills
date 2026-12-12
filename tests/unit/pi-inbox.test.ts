import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drain } from "../../harness/pi/extensions/inbox";

test("a report reaches the session once without submitting or replacing the draft", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-inbox-"));
  try {
    const session = { editor: "unfinished draft", messages: [] as string[] };
    const receive = (message: string) => session.messages.push(message);
    writeFileSync(join(dir, "pending.tmp"), "partial");
    writeFileSync(join(dir, "ready.report"), "From t2: finished");
    drain(dir, receive);
    drain(dir, receive);
    expect(session).toEqual({ editor: "unfinished draft", messages: ["From t2: finished"] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
