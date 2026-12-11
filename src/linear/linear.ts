import { Config, Effect, Redacted, Schema } from "effect";
import { BadArguments, FetchFailed, MalformedRecord } from "../platform/failures";
import { checkoutsInProjects, repositoryOf, type Checkouts } from "./checkouts";
import { main } from "../platform/platform";

const ENDPOINT = "https://api.linear.app/graphql";
const ANSWER_WITHIN = "20 seconds";
const USAGE = "usage: bun run linear issues <identifier or Linear issue URL>...\n       bun run linear project <project name>";
const PROJECT_PAGE = 100;

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9]*-[0-9]+$/;
const ISSUE_URL = /^https:\/\/linear\.app\/[^/]+\/issue\/([A-Za-z][A-Za-z0-9]*-[0-9]+)(?:[/?#].*)?$/;

export const identifierOf = (reference: string): string | undefined =>
  (IDENTIFIER.test(reference) ? reference : ISSUE_URL.exec(reference)?.[1])?.toUpperCase();

export type Command =
  | { readonly kind: "issues"; readonly identifiers: readonly string[] }
  | { readonly kind: "project"; readonly name: string };

export const parseCommand = (argv: readonly string[]): Effect.Effect<Command, BadArguments> => {
  const [kind, ...references] = argv;
  const name = references.join(" ").trim();
  if (kind === "project" && name !== "") return Effect.succeed({ kind, name });
  if (kind !== "issues" || references.length === 0) return Effect.fail(new BadArguments({ message: USAGE }));
  const unreadable = references.find((reference) => identifierOf(reference) === undefined);
  if (unreadable !== undefined) {
    return Effect.fail(new BadArguments({ message: `"${unreadable}" is neither an issue identifier such as ENG-123 nor a Linear issue URL\n${USAGE}` }));
  }
  return Effect.succeed({ kind, identifiers: [...new Set(references.map((reference) => identifierOf(reference) ?? reference))] });
};

const FIELDS = "identifier title description url branchName priority priorityLabel state { name type } team { key } project { name externalLinks { nodes { label url } } } labels { nodes { name } }";

const aliasOf = (index: number): string => `i${index}`;

export const requestOf = (identifiers: readonly string[]): string =>
  JSON.stringify({
    query: `query(${identifiers.map((_, i) => `$${aliasOf(i)}: String!`).join(", ")}) { ${identifiers
      .map((_, i) => `${aliasOf(i)}: issue(id: $${aliasOf(i)}) { ${FIELDS} }`)
      .join(" ")} }`,
    variables: Object.fromEntries(identifiers.map((identifier, i) => [aliasOf(i), identifier])),
  });

export const projectRequestOf = (name: string): string =>
  JSON.stringify({
    query: `query($project: String!) { projects(filter: { name: { eqIgnoreCase: $project } }) { nodes { name } } issues(first: ${PROJECT_PAGE}, filter: { project: { name: { eqIgnoreCase: $project } }, state: { type: { nin: ["completed", "canceled"] } } }) { pageInfo { hasNextPage } nodes { ${FIELDS} } } }`,
    variables: { project: name },
  });

const Named = Schema.Struct({ name: Schema.String });

const Link = Schema.Struct({ label: Schema.String, url: Schema.String });

const ProjectNode = Schema.Struct({ name: Schema.String, externalLinks: Schema.Struct({ nodes: Schema.Array(Link) }) });

const IssueNode = Schema.Struct({
  identifier: Schema.String,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  url: Schema.String,
  branchName: Schema.String,
  priority: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 })),
  priorityLabel: Schema.String,
  state: Schema.Struct({ name: Schema.String, type: Schema.String }),
  team: Schema.Struct({ key: Schema.String }),
  project: Schema.NullOr(ProjectNode),
  labels: Schema.Struct({ nodes: Schema.Array(Named) }),
});

const IssuesData = Schema.Record(Schema.String, Schema.NullOr(IssueNode));

const ProjectData = Schema.Struct({
  projects: Schema.Struct({ nodes: Schema.Array(Named) }),
  issues: Schema.Struct({ pageInfo: Schema.Struct({ hasNextPage: Schema.Boolean }), nodes: Schema.Array(IssueNode) }),
});

const Reply = Schema.Struct({
  data: Schema.optionalKey(Schema.NullOr(Schema.Unknown)),
  errors: Schema.optionalKey(Schema.Array(Schema.Struct({
    message: Schema.String,
    path: Schema.optionalKey(Schema.Array(Schema.Union([Schema.String, Schema.Finite]))),
  }))),
});

const decodeReply = Schema.decodeUnknownEffect(Schema.fromJsonString(Reply));
const decodeIssues = Schema.decodeUnknownEffect(IssuesData);
const decodeProject = Schema.decodeUnknownEffect(ProjectData);

export type Answer = { readonly status: number; readonly body: string };

export type Post = (request: string) => Effect.Effect<Answer, FetchFailed>;

export type Issue = ReturnType<ReturnType<typeof issueOf>>;

const linkOf = (checkouts: Checkouts) => ({ label, url }: typeof Link.Type) => {
  const repository = repositoryOf(url);
  return { label, url, checkouts: repository === undefined ? [] : (checkouts.get(repository) ?? []) };
};

const issueOf = (checkouts: Checkouts) => (node: typeof IssueNode.Type) => ({
  identifier: node.identifier,
  title: node.title,
  description: node.description,
  url: node.url,
  branch: node.branchName,
  state: node.state.name,
  stateType: node.state.type,
  team: node.team.key,
  project: node.project?.name ?? null,
  links: (node.project?.externalLinks.nodes ?? []).map(linkOf(checkouts)),
  labels: node.labels.nodes.map(({ name }) => name),
  priority: node.priorityLabel,
});

const NO_PRIORITY = 0;
const AFTER_LOW = 5;
const urgencyOf = ({ priority }: typeof IssueNode.Type): number => (priority === NO_PRIORITY ? AFTER_LOW : priority);

const unreadable = (status: number) => (error: { readonly message: string }): MalformedRecord =>
  new MalformedRecord({ message: `Linear answered HTTP ${status} with an unreadable body: ${error.message}` });

const ask = Effect.fnUntraced(function* (
  post: Post,
  request: string,
  subjectOf: (alias: string | number | undefined) => string,
): Effect.fn.Return<{ readonly status: number; readonly data: unknown }, FetchFailed | MalformedRecord> {
  const answer = yield* post(request);
  const reply = yield* decodeReply(answer.body).pipe(Effect.mapError(unreadable(answer.status)));
  const errors = reply.errors ?? [];
  if (errors.length > 0) {
    return yield* new FetchFailed({ message: errors.map(({ message, path }) => `${subjectOf(path?.[0])}: ${message}`).join("\n") });
  }
  if (answer.status !== 200) return yield* new FetchFailed({ message: `Linear answered HTTP ${answer.status}` });
  return { status: answer.status, data: reply.data };
});

const readIssues = Effect.fnUntraced(function* (identifiers: readonly string[], post: Post) {
  const { status, data } = yield* ask(post, requestOf(identifiers), (alias) =>
    identifiers.find((_, i) => aliasOf(i) === alias) ?? "Linear");
  const nodes = yield* decodeIssues(data ?? {}).pipe(Effect.mapError(unreadable(status)));
  const issues = identifiers.map((identifier, i) => ({ identifier, node: nodes[aliasOf(i)] }));
  const absent = issues.filter(({ node }) => node === undefined || node === null).map(({ identifier }) => identifier);
  if (absent.length > 0) return yield* new FetchFailed({ message: `Linear returned no issue for ${absent.join(", ")}` });
  return issues.flatMap(({ node }) => (node === undefined || node === null ? [] : [node]));
});

const readProject = Effect.fnUntraced(function* (name: string, post: Post) {
  const { status, data } = yield* ask(post, projectRequestOf(name), () => `project "${name}"`);
  const { projects, issues } = yield* decodeProject(data).pipe(Effect.mapError(unreadable(status)));
  if (projects.nodes.length === 0) return yield* new FetchFailed({ message: `Linear has no project named "${name}"` });
  if (issues.pageInfo.hasNextPage) {
    return yield* new FetchFailed({ message: `project "${name}" has more than ${PROJECT_PAGE} open issues; name the ones to read with \`linear issues\`` });
  }
  return issues.nodes.toSorted((a, b) => urgencyOf(a) - urgencyOf(b));
});

const NO_CHECKOUTS: Checkouts = new Map();

export const run = Effect.fnUntraced(function* <E, R>(command: Command, post: Post, findCheckouts: Effect.Effect<Checkouts, E, R>) {
  const nodes = yield* (command.kind === "issues" ? readIssues(command.identifiers, post) : readProject(command.name, post));
  const linked = nodes.some(({ project }) => (project?.externalLinks.nodes.length ?? 0) > 0);
  return nodes.map(issueOf(linked ? yield* findCheckouts : NO_CHECKOUTS));
});

const readKey = Config.Redacted("LINEAR_API_KEY").pipe(
  Effect.mapError(() => new FetchFailed({ message: "LINEAR_API_KEY is not set; it holds the Linear API key the issues are read with" })),
);

const fetchFailed = (error: unknown): FetchFailed => new FetchFailed({ message: `${ENDPOINT}: ${String(error)}` });

const exchange = Effect.fnUntraced(function* (key: Redacted.Redacted, request: string): Effect.fn.Return<Answer, FetchFailed> {
  const response = yield* Effect.tryPromise({
    try: (signal) => fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: Redacted.value(key) },
      body: request,
      signal,
    }),
    catch: fetchFailed,
  });
  const body = yield* Effect.tryPromise({ try: () => response.text(), catch: fetchFailed });
  return { status: response.status, body };
});

export const linearPost: Post = (request) =>
  readKey.pipe(
    Effect.flatMap((key) => exchange(key, request)),
    Effect.timeoutOrElse({
      duration: ANSWER_WITHIN,
      orElse: () => Effect.fail(new FetchFailed({ message: `${ENDPOINT}: no answer within ${ANSWER_WITHIN}` })),
    }),
  );

if (import.meta.main) {
  main(Effect.gen(function* () {
    const issues = yield* run(yield* parseCommand(process.argv.slice(2)), linearPost, checkoutsInProjects);
    console.log(JSON.stringify(issues, null, 2));
  }));
}
