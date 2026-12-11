import { Config, Effect, Redacted, Schema } from "effect";
import { BadArguments, FetchFailed, MalformedRecord } from "../platform/failures";
import { main } from "../platform/platform";

const ENDPOINT = "https://api.linear.app/graphql";
const ANSWER_WITHIN = "20 seconds";
const USAGE = "usage: bun run linear issues <identifier or Linear issue URL>...";

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9]*-[0-9]+$/;
const ISSUE_URL = /^https:\/\/linear\.app\/[^/]+\/issue\/([A-Za-z][A-Za-z0-9]*-[0-9]+)(?:[/?#].*)?$/;

export const identifierOf = (reference: string): string | undefined =>
  (IDENTIFIER.test(reference) ? reference : ISSUE_URL.exec(reference)?.[1])?.toUpperCase();

export type Command = { readonly kind: "issues"; readonly identifiers: readonly string[] };

export const parseCommand = (argv: readonly string[]): Effect.Effect<Command, BadArguments> => {
  const [kind, ...references] = argv;
  if (kind !== "issues" || references.length === 0) return Effect.fail(new BadArguments({ message: USAGE }));
  const unreadable = references.find((reference) => identifierOf(reference) === undefined);
  if (unreadable !== undefined) {
    return Effect.fail(new BadArguments({ message: `"${unreadable}" is neither an issue identifier such as ENG-123 nor a Linear issue URL\n${USAGE}` }));
  }
  return Effect.succeed({ kind, identifiers: [...new Set(references.map((reference) => identifierOf(reference) ?? reference))] });
};

const FIELDS = "identifier title description url branchName priorityLabel state { name type } team { key } project { name } labels { nodes { name } }";

const aliasOf = (index: number): string => `i${index}`;

export const requestOf = (identifiers: readonly string[]): string =>
  JSON.stringify({
    query: `query(${identifiers.map((_, i) => `$${aliasOf(i)}: String!`).join(", ")}) { ${identifiers
      .map((_, i) => `${aliasOf(i)}: issue(id: $${aliasOf(i)}) { ${FIELDS} }`)
      .join(" ")} }`,
    variables: Object.fromEntries(identifiers.map((identifier, i) => [aliasOf(i), identifier])),
  });

const Named = Schema.Struct({ name: Schema.String });

const IssueNode = Schema.Struct({
  identifier: Schema.String,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  url: Schema.String,
  branchName: Schema.String,
  priorityLabel: Schema.String,
  state: Schema.Struct({ name: Schema.String, type: Schema.String }),
  team: Schema.Struct({ key: Schema.String }),
  project: Schema.NullOr(Named),
  labels: Schema.Struct({ nodes: Schema.Array(Named) }),
});

const Reply = Schema.Struct({
  data: Schema.optionalKey(Schema.NullOr(Schema.Record(Schema.String, Schema.NullOr(IssueNode)))),
  errors: Schema.optionalKey(Schema.Array(Schema.Struct({
    message: Schema.String,
    path: Schema.optionalKey(Schema.Array(Schema.Union([Schema.String, Schema.Finite]))),
  }))),
});

const decodeReply = Schema.decodeUnknownEffect(Schema.fromJsonString(Reply));

export type Answer = { readonly status: number; readonly body: string };

export type Post = (request: string) => Effect.Effect<Answer, FetchFailed>;

const issueOf = (node: typeof IssueNode.Type) => ({
  identifier: node.identifier,
  title: node.title,
  description: node.description,
  url: node.url,
  branch: node.branchName,
  state: node.state.name,
  stateType: node.state.type,
  team: node.team.key,
  project: node.project?.name ?? null,
  labels: node.labels.nodes.map(({ name }) => name),
  priority: node.priorityLabel,
});

export const run = Effect.fnUntraced(function* (command: Command, post: Post) {
  const { identifiers } = command;
  const answer = yield* post(requestOf(identifiers));
  const reply = yield* decodeReply(answer.body).pipe(
    Effect.mapError((error) => new MalformedRecord({ message: `Linear answered HTTP ${answer.status} with an unreadable body: ${error.message}` })),
  );
  const identifierAt = (alias: string | number | undefined): string =>
    identifiers.find((_, i) => aliasOf(i) === alias) ?? "Linear";
  const errors = reply.errors ?? [];
  if (errors.length > 0) {
    return yield* new FetchFailed({ message: errors.map(({ message, path }) => `${identifierAt(path?.[0])}: ${message}`).join("\n") });
  }
  if (answer.status !== 200) return yield* new FetchFailed({ message: `Linear answered HTTP ${answer.status}` });
  const issues = identifiers.map((identifier, i) => ({ identifier, node: reply.data?.[aliasOf(i)] }));
  const absent = issues.filter(({ node }) => node === undefined || node === null).map(({ identifier }) => identifier);
  if (absent.length > 0) return yield* new FetchFailed({ message: `Linear returned no issue for ${absent.join(", ")}` });
  return issues.flatMap(({ node }) => (node === undefined || node === null ? [] : [issueOf(node)]));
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
    const issues = yield* run(yield* parseCommand(process.argv.slice(2)), linearPost);
    console.log(JSON.stringify(issues, null, 2));
  }));
}
