import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { FetchFailed } from "../../src/platform/failures";
import { identifierOf, parseCommand, requestOf, run, type Answer, type Post } from "../../src/linear/linear";
import { said, saidBy, value, valueOf } from "../lib/effect";

const node = (identifier: string) => ({
  identifier,
  title: "Read tickets",
  description: null,
  url: `https://linear.app/acme/issue/${identifier.toLowerCase()}/read-tickets`,
  branchName: `${identifier.toLowerCase()}-read-tickets`,
  priorityLabel: "No priority",
  state: { name: "Todo", type: "unstarted" },
  team: { key: identifier.slice(0, identifier.indexOf("-")) },
  project: null,
  labels: { nodes: [{ name: "Feature" }] },
});

const answering = (answer: Answer): { readonly post: Post; readonly sent: string[] } => {
  const sent: string[] = [];
  return { sent, post: (request) => Effect.sync(() => (sent.push(request), answer)) };
};

const ok = (body: unknown): Answer => ({ status: 200, body: JSON.stringify(body) });

const command = (...references: string[]) => value(parseCommand(["issues", ...references]));

describe("an issue reference", () => {
  test("a Linear issue URL yields its identifier rather than being refused as not an identifier", () => {
    expect(identifierOf("https://linear.app/acme/issue/ENG-123/read-tickets")).toBe("ENG-123");
    expect(identifierOf("https://linear.app/acme/issue/eng-123")).toBe("ENG-123");
  });

  test("a lowercase identifier is upper-cased rather than sent as typed", () => {
    expect(identifierOf("eng-7")).toBe("ENG-7");
  });

  test("a URL on another host is refused rather than read as a Linear issue", () => {
    expect(identifierOf("https://example.com/acme/issue/ENG-123")).toBeUndefined();
    expect(identifierOf("ENG")).toBeUndefined();
  });
});

describe("the issues command", () => {
  test("the same issue named twice is fetched once rather than twice", () => {
    expect(command("ENG-1", "https://linear.app/acme/issue/eng-1/x", "OPS-2").identifiers).toEqual(["ENG-1", "OPS-2"]);
  });

  test("no reference or an unreadable one is refused before any request rather than sent", () => {
    expect(said(parseCommand(["issues"]))).toContain("usage:");
    expect(said(parseCommand(["issues", "ENG-1", "nope"]))).toContain('"nope" is neither');
  });

  test("the request passes each identifier as a variable rather than splicing it into the query text", () => {
    const request = Schema.decodeSync(Schema.fromJsonString(Schema.Struct({
      query: Schema.String,
      variables: Schema.Record(Schema.String, Schema.String),
    })))(requestOf(["ENG-1", "OPS-2"]));
    expect(request.variables).toEqual({ i0: "ENG-1", i1: "OPS-2" });
    expect(request.query).not.toContain("ENG-1");
  });
});

describe("a Linear reply", () => {
  test("found issues come back in the order asked rather than the reply's key order", async () => {
    const { post } = answering(ok({ data: { i1: node("OPS-2"), i0: node("ENG-1") } }));
    const issues = await valueOf(run(command("ENG-1", "OPS-2"), post));
    expect(issues.map(({ identifier }) => identifier)).toEqual(["ENG-1", "OPS-2"]);
    expect(issues[0]).toMatchObject({ branch: "eng-1-read-tickets", state: "Todo", team: "ENG", project: null, labels: ["Feature"] });
  });

  test("a missing issue fails naming the identifier asked for rather than the query alias", async () => {
    const { post } = answering(ok({
      data: null,
      errors: [{ message: "Entity not found: Issue", path: ["i1"], extensions: { code: "INPUT_ERROR" } }],
    }));
    expect(await saidBy(run(command("ENG-1", "OPS-2"), post))).toBe("OPS-2: Entity not found: Issue");
  });

  test("a refused key fails with Linear's message rather than an empty issue list", async () => {
    const { post } = answering({
      status: 401,
      body: JSON.stringify({ data: null, errors: [{ message: "Authentication required, not authenticated", extensions: { code: "AUTHENTICATION_ERROR" } }] }),
    });
    expect(await saidBy(run(command("ENG-1"), post))).toBe("Linear: Authentication required, not authenticated");
  });

  test("a non-JSON body fails as unreadable rather than as no issues", async () => {
    const { post } = answering({ status: 502, body: "<html>Bad gateway</html>" });
    expect(await saidBy(run(command("ENG-1"), post))).toContain("Linear answered HTTP 502 with an unreadable body");
  });

  test("a network failure from the post passes through rather than being retried as a different error", async () => {
    const post: Post = () => Effect.fail(new FetchFailed({ message: "offline" }));
    expect(await saidBy(run(command("ENG-1"), post))).toBe("offline");
  });
});
