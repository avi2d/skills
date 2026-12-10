import { describe, expect, test } from "bun:test";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { MUSE, OPUS, eventOf, promptsSent, readCallOf, readResultOf, userOf } from "../lib/haiku-compaction";

describe("haiku-compaction tool result stubs", () => {
  test("a finished turn's tool output reaches Haiku as a stub with its size, not the output itself", async () => {
    const [history] = await promptsSent(eventOf([userOf("read the notes"), readCallOf("notes.txt"), readResultOf("notes.txt", "alpha-bravo ".repeat(20))]));
    expect(history).not.toContain("alpha-bravo");
    expect(history).toContain("[Tool result]: [output hidden before summarizing: 240 chars]");
    expect(history).toContain('read(path="notes.txt")');
  });

  test("a short tool result reaches Haiku whole instead of as a stub", async () => {
    const sha = "da39a3ee5e6b4b0d3255bfef95601890afd80709";
    const [history] = await promptsSent(eventOf([userOf("what changed"), readCallOf("sha.txt"), readResultOf("sha.txt", sha)]));
    expect(history).toContain(sha);
    expect(history).not.toContain("output hidden");
  });

  test("a stubbed tool result keeps every URL the output held, in every session kind", async () => {
    const body = `${"release notes ".repeat(20)}https://github.com/o/r/pull/123${" packed changes ".repeat(20)}https://example.com/docs`;
    for (const model of [OPUS, MUSE]) {
      const [history] = await promptsSent(eventOf([userOf("read the notes"), readCallOf("notes.txt"), readResultOf("notes.txt", body)]), model);
      expect(history).toContain("https://github.com/o/r/pull/123");
      expect(history).toContain("https://example.com/docs");
      expect(history).not.toContain("release notes release notes");
      expect(history).toContain("output hidden before summarizing:");
    }
  });

  test("a result that is mostly URLs reaches Haiku whole when its stub would be longer", async () => {
    const links = ["https://example.com/alpha/pull/1", "https://example.com/beta/pull/22", "https://example.com/gamma/pull/333", "https://example.com/delta/pull/4444"].join(" ");
    const [history] = await promptsSent(eventOf([userOf("list the pulls"), readCallOf("pulls.txt"), readResultOf("pulls.txt", links)]));
    expect(history).toContain(links);
    expect(history).not.toContain("output hidden");
  });

  test("a stubbed result carries markdown-wrapped URLs without the wrapping", async () => {
    const body = `${"changelog entries ".repeat(20)}\`https://example.com/docs\` and **https://example.com/api**`;
    const [history] = await promptsSent(eventOf([userOf("read the changelog"), readCallOf("notes.txt"), readResultOf("notes.txt", body)]));
    expect(history).toContain("https://example.com/docs");
    expect(history).toContain("https://example.com/api");
    expect(history).not.toContain("docs`");
    expect(history).not.toContain("api**");
  });

  test("a stubbed result keeps a URL with balanced parentheses whole", async () => {
    const body = `${"search results ".repeat(20)}https://en.wikipedia.org/wiki/Rust_(programming_language) and [docs](https://example.com/api) |[pr](https://github.com/o/r/pull/1)| _[more](https://example.com/more)_ [a](https://x.y/a)[b](https://x.y/b) (see https://example.com/notes.)`;
    const [history] = await promptsSent(eventOf([userOf("search the web"), readCallOf("web.txt"), readResultOf("web.txt", body)]));
    expect(history).toContain("https://en.wikipedia.org/wiki/Rust_(programming_language)");
    expect(history).toContain("https://example.com/api");
    expect(history).not.toContain("api)");
    expect(history).toContain("https://github.com/o/r/pull/1");
    expect(history).not.toContain("https://github.com/o/r/pull/1)|");
    expect(history).toContain("https://example.com/more");
    expect(history).not.toContain("https://example.com/more)_");
    expect(history).toContain("https://x.y/a");
    expect(history).toContain("https://x.y/b");
    expect(history).not.toContain("https://x.y/a)[b");
    expect(history).toContain("https://example.com/notes");
    expect(history).not.toContain("https://example.com/notes.");
  });

  test("a result with no text leaves Haiku no stub line instead of a zero-char stub", async () => {
    const shot: AgentMessage = {
      role: "toolResult",
      toolCallId: "call-shot",
      toolName: "read",
      content: [{ type: "image", data: "aGk=", mimeType: "image/png" }],
      isError: false,
      timestamp: 0,
    };
    const [history] = await promptsSent(eventOf([userOf("look at this"), readCallOf("shot.png"), shot]));
    expect(history).not.toContain("output hidden");
    expect(history).not.toContain("0 chars");
  });

  test("a failed tool call's error reaches Haiku whole instead of as a stub", async () => {
    const [history] = await promptsSent(eventOf([userOf("read it"), readCallOf("gone.txt"), readResultOf("gone.txt", "ENOENT: no such file gone.txt\n    at openSync (node:internal/fs:594:3)\n".repeat(4), true)]));
    expect(history).toContain("ENOENT: no such file gone.txt");
    expect(history).not.toContain("output hidden");
  });

  test("the split turn's prefix keeps its tool output while the history before it is hidden", async () => {
    const [history, prefix] = await promptsSent(
      eventOf([userOf("earlier"), readCallOf("old.txt"), readResultOf("old.txt", "old-body ".repeat(20))], {
        isSplitTurn: true,
        turnPrefixMessages: [userOf("current"), readCallOf("new.txt"), readResultOf("new.txt", "new-body ".repeat(20))],
      }),
    );
    expect(history).not.toContain("old-body");
    expect(prefix).toContain("new-body");
    expect(prefix).not.toContain("output hidden");
  });
});
