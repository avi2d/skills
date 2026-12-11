import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { FetchFailed } from "../../src/platform/failures";
import { repositoryOf, type Checkouts } from "../../src/linear/checkouts";
import { identifierOf, parseCommand, projectRequestOf, requestOf, run, type Answer, type Post } from "../../src/linear/linear";
import { said, saidBy, value, valueOf } from "../lib/effect";

const node = (identifier: string, priority = 0) => ({
  identifier,
  title: "Read tickets",
  description: null,
  url: `https://linear.app/acme/issue/${identifier.toLowerCase()}/read-tickets`,
  branchName: `${identifier.toLowerCase()}-read-tickets`,
  priority,
  priorityLabel: ["No priority", "Urgent", "High", "Medium", "Low"][priority],
  state: { name: "Todo", type: "unstarted" },
  team: { key: identifier.slice(0, identifier.indexOf("-")) },
  project: null,
  labels: { nodes: [{ name: "Feature" }] },
});

const NO_CHECKOUTS = Effect.succeed<Checkouts>(new Map());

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
    expect(command("ENG-1", "https://linear.app/acme/issue/eng-1/x", "OPS-2")).toEqual({ kind: "issues", identifiers: ["ENG-1", "OPS-2"] });
  });

  test("a project name in several words is read as one name rather than refused", () => {
    expect(value(parseCommand(["project", "Mobile", "app"]))).toEqual({ kind: "project", name: "Mobile app" });
    expect(said(parseCommand(["project"]))).toContain("usage:");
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

const projectReply = (nodes: unknown[], projects = [{ name: "Mobile" }], hasNextPage = false) =>
  ok({ data: { projects: { nodes: projects }, issues: { pageInfo: { hasNextPage }, nodes } } });

describe("a project's issues", () => {
  test("the project name travels as a variable rather than inside the query text", () => {
    const request = Schema.decodeSync(Schema.fromJsonString(Schema.Struct({
      query: Schema.String,
      variables: Schema.Record(Schema.String, Schema.String),
    })))(projectRequestOf('Mobile" } }'));
    expect(request.variables).toEqual({ project: 'Mobile" } }' });
    expect(request.query).not.toContain("Mobile");
  });

  test("Urgent comes first and no priority comes last rather than first for its 0", async () => {
    const { post } = answering(projectReply([node("ENG-4", 0), node("ENG-3", 4), node("ENG-2", 2), node("ENG-1", 1), node("ENG-5", 3)]));
    const issues = await valueOf(run(value(parseCommand(["project", "Mobile"])), post, NO_CHECKOUTS));
    expect(issues.map(({ identifier, priority }) => `${identifier} ${priority}`))
      .toEqual(["ENG-1 Urgent", "ENG-2 High", "ENG-5 Medium", "ENG-3 Low", "ENG-4 No priority"]);
  });

  test("an unknown project fails naming it rather than printing an empty list", async () => {
    const { post } = answering(projectReply([], []));
    expect(await saidBy(run(value(parseCommand(["project", "Nope"])), post, NO_CHECKOUTS))).toBe('Linear has no project named "Nope"');
  });

  test("a project with more open issues than one page fails rather than printing a cut list", async () => {
    const { post } = answering(projectReply([node("ENG-1", 1)], [{ name: "Mobile" }], true));
    expect(await saidBy(run(value(parseCommand(["project", "Mobile"])), post, NO_CHECKOUTS))).toContain("more than 100 open issues");
  });
});

describe("a Linear reply", () => {
  test("found issues come back in the order asked rather than the reply's key order", async () => {
    const { post } = answering(ok({ data: { i1: node("OPS-2"), i0: node("ENG-1") } }));
    const issues = await valueOf(run(command("ENG-1", "OPS-2"), post, NO_CHECKOUTS));
    expect(issues.map(({ identifier }) => identifier)).toEqual(["ENG-1", "OPS-2"]);
    expect(issues[0]).toMatchObject({ branch: "eng-1-read-tickets", state: "Todo", team: "ENG", project: null, labels: ["Feature"], links: [] });
  });

  test("a project link to a cloned repository carries its checkouts and any other link carries none", async () => {
    const links = [{ label: "Repository", url: "https://github.com/acme/mobile" }, { label: "Design", url: "https://www.figma.com/file/abc/Mobile" }];
    const { post } = answering(ok({ data: { i0: { ...node("ENG-1"), project: { name: "Mobile", externalLinks: { nodes: links } } } } }));
    const cloned = Effect.succeed<Checkouts>(new Map([["github.com/acme/mobile", ["/home/a/Projects/mobile"]]]));
    const [issue] = await valueOf(run(command("ENG-1"), post, cloned));
    expect(issue?.project).toBe("Mobile");
    expect(issue?.links).toEqual([
      { label: "Repository", url: "https://github.com/acme/mobile", checkouts: ["/home/a/Projects/mobile"] },
      { label: "Design", url: "https://www.figma.com/file/abc/Mobile", checkouts: [] },
    ]);
  });

  test("issues whose project has no links never look for checkouts rather than scanning for nothing", async () => {
    const { post } = answering(ok({ data: { i0: node("ENG-1") } }));
    const [issue] = await valueOf(run(command("ENG-1"), post, Effect.die("looked for checkouts")));
    expect(issue?.links).toEqual([]);
  });

  test("a missing issue fails naming the identifier asked for rather than the query alias", async () => {
    const { post } = answering(ok({
      data: null,
      errors: [{ message: "Entity not found: Issue", path: ["i1"], extensions: { code: "INPUT_ERROR" } }],
    }));
    expect(await saidBy(run(command("ENG-1", "OPS-2"), post, NO_CHECKOUTS))).toBe("OPS-2: Entity not found: Issue");
  });

  test("a refused key fails with Linear's message rather than an empty issue list", async () => {
    const { post } = answering({
      status: 401,
      body: JSON.stringify({ data: null, errors: [{ message: "Authentication required, not authenticated", extensions: { code: "AUTHENTICATION_ERROR" } }] }),
    });
    expect(await saidBy(run(command("ENG-1"), post, NO_CHECKOUTS))).toBe("Linear: Authentication required, not authenticated");
  });

  test("a non-JSON body fails as unreadable rather than as no issues", async () => {
    const { post } = answering({ status: 502, body: "<html>Bad gateway</html>" });
    expect(await saidBy(run(command("ENG-1"), post, NO_CHECKOUTS))).toContain("Linear answered HTTP 502 with an unreadable body");
  });

  test("a network failure from the post passes through rather than being retried as a different error", async () => {
    const post: Post = () => Effect.fail(new FetchFailed({ message: "offline" }));
    expect(await saidBy(run(command("ENG-1"), post, NO_CHECKOUTS))).toBe("offline");
  });
});

describe("a repository address", () => {
  test("an ssh origin and the https page of one repository give one key rather than two", () => {
    expect(repositoryOf("git@github.com:Acme/Mobile.git")).toBe("github.com/acme/mobile");
    expect(repositoryOf("https://github.com/acme/mobile/")).toBe("github.com/acme/mobile");
    expect(repositoryOf("https://github.com/acme/mobile.git\n")).toBe("github.com/acme/mobile");
  });

  test("an ssh URL with a port in a nested group keeps the whole path rather than its last two parts", () => {
    expect(repositoryOf("ssh://git@gitlab.example.com:2222/web/apps/main.git")).toBe("gitlab.example.com/web/apps/main");
  });

  test("an address without both an owner and a repository gives no key rather than a host alone", () => {
    expect(repositoryOf("https://linear.app/")).toBeUndefined();
    expect(repositoryOf("https://github.com/acme")).toBeUndefined();
    expect(repositoryOf("mailto:team@example.com")).toBeUndefined();
    expect(repositoryOf("not an address")).toBeUndefined();
  });
});
