import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { deliverAsPaneAgent, metadataRequest, send, type Snapshot } from "../../harness/pi/extensions/herdr-model-label";
import { fakeHerdr, get, methods, PANE } from "./lib/fake-herdr";

const SESSION = join(import.meta.dir, "..", "fixtures", "herdr-pi-session.ts");

async function untilTrue(done: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !done(); attempt += 1) await Bun.sleep(25);
  expect(done()).toBe(true);
}

function fakeHcBin(dir: string): { bin: string; log: string } {
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const log = join(dir, "calls");
  writeFileSync(join(bin, "hc"), "#!/bin/sh\nprintf '%s\\n' \"$@\" >> \"$HC_LOG\"\n");
  chmodSync(join(bin, "hc"), 0o755);
  return { bin, log };
}

function hcCalls(log: string): string[][] {
  let text = "";
  try {
    text = readFileSync(log, "utf8");
  } catch {
    return [];
  }
  const rows = text.split("\n").filter((row) => row !== "");
  const grouped: string[][] = [];
  for (let i = 0; i + 3 <= rows.length; i += 3) grouped.push(rows.slice(i, i + 3));
  return grouped;
}

const snapshot: Snapshot = { model: "m", provider: "fake", thinking: "high", usage: { tokens: 1000, contextWindow: 200_000 }, elapsedMs: 0 };
const request = metadataRequest(PANE, snapshot, 1);

describe("send", () => {
  test("delivers the request as one JSON line and resolves on the reply", async () => {
    await fakeHerdr(["pi"], async ({ socket, received }) => {
      expect(await send(socket, request)).toBe(true);
      expect(received).toEqual([request]);
    });
  });

  test("resolves false when nothing listens", async () => {
    await fakeHerdr(["pi"], async ({ dir }) => {
      expect(await send(`${dir}/absent.sock`, request)).toBe(false);
    });
  });
});

describe("deliverAsPaneAgent", () => {
  const poll = { attempts: 5, intervalMs: 1 };

  test("reports only once herdr has detected pi in the pane", async () => {
    await fakeHerdr([undefined, "codex", "pi"], async ({ socket, received }) => {
      await deliverAsPaneAgent({ socket, pane: PANE }, process.pid, poll)(request);
      expect(methods(received)).toEqual(["pane.process_info", "pane.get", "pane.get", "pane.get", "pane.report_metadata"]);
      expect(received.at(-1)).toEqual(request);
    });
  });

  test("reports nothing while herdr never detects pi", async () => {
    await fakeHerdr(["codex"], async ({ socket, received }) => {
      await deliverAsPaneAgent({ socket, pane: PANE }, process.pid, poll)(request);
      expect(methods(received)).toEqual(["pane.process_info", ...Array.from({ length: poll.attempts }, () => "pane.get")]);
    });
  });

  test("reports nothing from a process outside the pane's foreground job", async () => {
    await fakeHerdr(["pi"], async (herdr) => {
      herdr.foreground = [process.pid + 1];
      await deliverAsPaneAgent({ socket: herdr.socket, pane: PANE }, process.pid, poll)(request);
      expect(methods(herdr.received)).toEqual(["pane.process_info"]);
    });
  });
});

describe("hc label", () => {
  test("sets pi.model at start, does not call hc again on a repeated turn, and clears it on shutdown", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hc-label-"));
    try {
      const { bin, log } = fakeHcBin(dir);
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        HC_TERMINAL_ID: "t4c",
        HC_LOG: log,
        PATH: `${bin}:${process.env.PATH ?? ""}`,
        TMPDIR: dir,
      };
      delete env.HERDR_ENV;
      delete env.HERDR_SOCKET_PATH;
      delete env.HERDR_PANE_ID;
      const proc = Bun.spawn([process.execPath, SESSION, "openrouter", "meta/muse-spark-1.3", "200000"], {
        env,
        stdin: "pipe",
        stdout: "pipe",
      });
      const lines = createInterface({ input: Readable.fromWeb(proc.stdout) })[Symbol.asyncIterator]();
      try {
        expect((await lines.next()).value).toBe("started");
        await untilTrue(() => hcCalls(log).length >= 1);
        expect(hcCalls(log)).toEqual([["label", "t4c", "pi.model=openrouter/meta/muse-spark-1.3"]]);
        await proc.stdin.write("turn 5000\n");
        await proc.stdin.flush();
        expect((await lines.next()).value).toBe("turned");
        await Bun.sleep(500);
        expect(hcCalls(log)).toEqual([["label", "t4c", "pi.model=openrouter/meta/muse-spark-1.3"]]);
        await proc.stdin.write("stop\n");
        await proc.stdin.flush();
        expect((await lines.next()).value).toBe("stopped");
        await untilTrue(() => hcCalls(log).length >= 2);
        expect(hcCalls(log)).toEqual([
          ["label", "t4c", "pi.model=openrouter/meta/muse-spark-1.3"],
          ["label", "t4c", "pi.model="],
        ]);
      } finally {
        proc.kill();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);

  test("keeps the socket report when the terminal label is also set", async () => {
    await fakeHerdr(["pi"], async (herdr) => {
      const dir = mkdtempSync(join(tmpdir(), "hc-label-"));
      try {
        const { bin, log } = fakeHcBin(dir);
        const env: NodeJS.ProcessEnv = {
          ...process.env,
          HERDR_ENV: "1",
          HERDR_SOCKET_PATH: herdr.socket,
          HERDR_PANE_ID: PANE,
          HC_TERMINAL_ID: "t4c",
          HC_LOG: log,
          PATH: `${bin}:${process.env.PATH ?? ""}`,
          TMPDIR: herdr.dir,
        };
        const proc = Bun.spawn([process.execPath, SESSION, "fake", "fake-model", "200000"], {
          env,
          stdin: "pipe",
          stdout: "pipe",
        });
        herdr.foreground = [proc.pid];
        const lines = createInterface({ input: Readable.fromWeb(proc.stdout) })[Symbol.asyncIterator]();
        const reports = (): unknown[] => herdr.received.filter((m) => get(m, "method") === "pane.report_metadata");
        try {
          expect((await lines.next()).value).toBe("started");
          await untilTrue(() => hcCalls(log).length >= 1 && reports().length >= 1);
          expect(hcCalls(log)).toEqual([["label", "t4c", "pi.model=fake/fake-model"]]);
          expect(get(get(reports().at(-1), "params"), "display_agent")).toBe("pi · fake-model high");
          await proc.stdin.write("stop\n");
          await proc.stdin.flush();
          expect((await lines.next()).value).toBe("stopped");
          await untilTrue(() => hcCalls(log).length >= 2);
          expect(hcCalls(log)[1]).toEqual(["label", "t4c", "pi.model="]);
        } finally {
          proc.kill();
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }, 20_000);
});
