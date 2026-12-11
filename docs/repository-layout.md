---
kind: reference
---
# Repository layout

The repository layout is every top-level path and what it holds.

| Path | What it holds |
| --- | --- |
| `library/` | one directory per domain, such as `writing` or `engineering`, each holding a `rules/`, a `skills/` and a `references/` directory, with a `.gitkeep` in one that holds no Body |
| `library/<domain>/rules/` | the Rules, one directory each, which a Dispatcher fires by trigger |
| `library/<domain>/skills/`, `library/<domain>/references/` | the other two Kinds of Body |
| `selection.toml` | the Rule, Skill and Reference lists of the default Profile, and each model Profile's Rule additions and removals against it, with optional tool limits, and in `default_models` the models that run the default Profile on purpose |
| `src/dispatcher/` | one Dispatcher adapter per harness, the dispatch core, and every other module a Dispatcher bundle ships |
| `src/generate/` | the generator, which writes the bundles, the dispatch index, and the Hub, and the linker |
| `src/bodies/` | what reads the Bodies and `selection.toml` |
| `src/eval/` | what `bun run eval` runs to measure a Rule |
| `src/context/` | what `bun run context-index` and `bun run context-report` run to read the opening context of stored sessions |
| `src/docs/`, `src/report/` | what `bun run docs` and `bun run dispatch-report` run |
| `src/model-pick/` | what `bun run model-pick` runs to pick the model for an agent the `dispatch-agents` Skill starts |
| `src/linear/` | what `bun run linear` runs to read the Linear issues the `dispatch-agents` Skill turns into tasks, and the local checkouts of their projects' repositories |
| `src/monitor/` | the standalone CLI for verification, report collection and session load receipts |
| `src/platform/` | the Effect layer, file access, frontmatter field readers and failures the rest of `src/` shares |
| `tests/` | the suite, run with `bunx checks-test --changed` |
| `evals/` | the ablation that measures what a Rule or a Reference changes |
| `evals/sweeps/` | one committed record per sweep, and the page `bun run docs` writes from them |
| `harness/` | each harness's Contract and the shared sources the Dispatcher bundles, which [The harness Contracts](contracts.md) describes |
| `generated/` | the Hub, the Dispatcher bundles and the dispatch index, written by `bun run generate` and never committed |
| `repos/` | links to library source for agents to read, and never committed |
| `docs/` | the pages linked below, and the decision records in `docs/adr/` |
| `.skills.json` | the repository's Rule switches and agent test settings |
| `package.json` | scripts, dependencies, and the release version |
| `CHANGELOG.md` | what each release changed, with links to its pull requests, written by `bun run build` |
