# skills

The skills repository holds instructions for coding agents, written once and delivered to pi, Claude Code and Codex.
Each harness runs a Dispatcher built here, which fires a Rule when its trigger matches rather than waiting for the model to load it.
Use it to keep one set of agent instructions for every harness you run, and to have each instruction arrive when the work calls for it.
[Why this repository exists](docs/why.md) says what it replaced, and [the glossary](docs/glossary.md) defines its terms.

## Before you begin

- Bun, at the version `.bun-version` pins, which runs every command below.
- Git, to clone the repository.
- At least one harness: pi 1.5.1, Claude Code 2.1.280 or Codex 0.155.0-alpha.16.

## Install

[Install and uninstall skills](docs/install.md) says how to clone, link and unlink the checkout.
[Verify a skills installation](docs/verify-installation.md) checks what reached your home.
[Collect Skills installation reports](docs/collect-installation-reports.md) checks what reached several accounts.
[Watch Skills installation alerts](docs/watch-installation-alerts.md) shows when a finding starts and what clears it.
[Check what a Skills session loaded](docs/check-session-loads.md) compares what each launch read.

## Switch a Body on or off

To switch a Body on or off for every repository:

1. Add its name to, or remove it from, a list in `selection.toml`.
   A Rule is listed in the default Profile's `rules`, and another Profile names only the Rules it adds in `add` and the ones it removes in `drop`.
   A Skill or a Reference is listed only in the default Profile, which every other Profile shares.
1. Run `bun run generate`.

A Rule's refusal still runs when `selection.toml` leaves the Rule off.
To turn off a Rule and its refusals in one repository, list it under `rules.off` in that repository's `.skills.json`:

```json
{ "rules": { "off": ["fix-what-you-see"] } }
```

The Dispatcher reads the switch at every prompt, so you do not need to run `bun run generate`.
[Repository settings](docs/repository-settings.md) lists the other switches.

## Get an edited Rule into the next session

To get an edited Rule into the next session:

1. Edit `library/<domain>/rules/<name>/SKILL.md`.
1. Run `bun run generate`.
1. Start a new session.

The dispatch index carries a copy of each Rule's text, so a session gets the text as it was when `bun run generate` last ran.
An edit to the text of a Skill or a Reference needs no generate, because the Hub links to the Body itself.

## See what fired

To see what fired:

1. Read `~/.local/state/skills/dispatch.log`.
   Every Dispatcher appends a line there for each Rule it injects, delivers or refuses with, and for each predicate it could not ask.
   A line looks like `2026-09-25T07:23:06.330Z <session> deliver typescript-best-practices: file-matches matched src/a.ts`.
1. Run `bun run dispatch-report`.
   It reads the last week of the log and lists the active Rules that reached no session, the sessions that lost a Rule, and the sessions that asked `repo-contains` of no tree or a partial one.

## Read opening context

[Read stored session context](docs/context-sessions.md) says how to index and read stored opening requests.

## Where things are

[Repository layout](docs/repository-layout.md) says what each top-level path holds.

## Related topics

- [Troubleshoot skills](docs/troubleshooting.md)
- [Write a Rule](docs/write-a-rule.md)
- [Measure a Rule](docs/measure-a-rule.md)
- [Develop this repository](docs/develop.md)
- [Frontmatter fields](docs/frontmatter.md)
- [Trigger predicates](docs/triggers.md)
- [The link map](docs/links.md)
- [The skills config](docs/config.md)
- [Repository settings](docs/repository-settings.md)
- [Eval variables](docs/eval-variables.md)
- [Eval cases](docs/eval-cases.md)
- [The harness Contracts](docs/contracts.md)
- [How a Rule reaches a harness](docs/how-a-rule-reaches-a-harness.md)
- [Why this repository exists](docs/why.md)
- [Glossary](docs/glossary.md)
- [Decision records](docs/adr/README.md)
