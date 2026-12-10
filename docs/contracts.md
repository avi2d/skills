---
kind: reference
---
# The harness Contracts

A harness's Contract is the settings, hooks and extensions `harness/<name>/` holds for it, and a reader looks one up to find what a harness is set to do.
`harness/common/` and `harness/local-tests/` hold shared sources the Dispatcher bundles rather than a Contract, as [How a Rule reaches a harness](how-a-rule-reaches-a-harness.md#where-dispatch-logic-goes) records.
[The link map](links.md) says where in $HOME each file is linked or written.

## Hand-written settings

Every file in a Contract is written by hand, never generated.
The [no-mistakes](#no-mistakes) config is not in `harness/` at all, because it names the machine's own home.
A harness rewrites its settings at runtime, and a generated file with a second writer would fail the suite on every launch.

Every file but `harness/pi/settings.json` is linked.
`bun run link` writes `~/.pi/agent/settings.json` from that file instead, keeping the keys pi writes by itself, so pi's writes stay out of the checkout.

## pi

| File | Holds |
| --- | --- |
| `harness/pi/settings.json` | pi's settings |
| `harness/pi/keybindings.json` | pi's key bindings |
| `harness/pi/claude-bridge.json` | the settings of the `claude-bridge` provider |
| `harness/pi/extensions/session-name.ts` | an extension that names a session after its first prompt, a firstmate worker after its task, and leaves a firstmate main session unnamed |
| `harness/pi/extensions/herdr-model-label.ts` | an extension that shows a session's model, thinking level as one or two letters with nothing shown when thinking is off, context use as a whole percent on a window of 1M tokens or more and as absolute counts on a smaller one, and elapsed time in herdr's agent list, leading a firstmate worker's model token, one started with `FM_TASK_ID`, with `└`, and putting the model family's mark in place of the family name leading the model id: the Nerd Font Claude and OpenAI logos for `claude-bridge`, `openai` and `openai-codex`, and a dolphin and `∞` for DeepSeek and Muse under `opencode-go`, with a trailing `-contributor` on a marked name shown as `-c`, and reporting only from the pi in the pane's foreground job, so a pi started inside it under tmux leaves the pane's row alone |
| `harness/pi/extensions/transcript-style/` | an extension that puts the reply ending a turn on the user message background with an accent edge in the session firstmate launched no pane for, one without `FM_TASK_INBOX`, and leaves pi's own look whenever pi's reply component changes shape, and that colours the command of a bash call by shell syntax in the theme's syntax colours, with its strings in the theme's muted grey, and that folds the result of every tool pi has a definition for, codemode included, until a click on its block in fullscreen, or pi's expand key, opens it, and names in its dim hint the click in fullscreen and the key in regular mode: a long bash or powershell command shows its first three rows and a dim count of the rest, a user message of more than 12 rows shows its first 8 rows and a dim count of the rest on its band, a result shows one dim line with its outcome, its line count, its image count and a codemode script's call count above pi's own warnings and timing, and opened output is coloured by meaning in the theme's error, warning, success, diff and link colours instead of its grey, except a write, an edit and a read of a language pi highlights, which keep pi's own look, and the images a result carries, which pi draws outside the renderer, or which open as pi's text fallback where pi does not draw them, and that, in every session, shows the local hours and minutes pi stored with each user message, dim at the right of the last row of its band, and opens each model call with a full-width rule naming its turn number, a count of the model calls along the current branch of the session, and the context it sent, its output with the thinking share, its cache read and cache write, and its cost when pi reports one, then the stored local time of that answer, which a narrow terminal keeps whole by shortening the rule and then the figures, both times dim, never ticking, and carrying the date only when the day is not today, and puts on the last row of each tool's block, or on a row below the images pi draws, the tokens that result added to the next call, marked `≈` where it is pi's estimate, which it is until that call ends, or a share of growth split by estimate across the other messages that call carries, in the theme's warning colour from 10,000 tokens, with a click still landing on the row pi drew |
| `harness/pi/extensions/copy-selection.ts` | an extension that copies the fullscreen selection on `ctrl+x` and `super+c`, and leaves both keys silent in the editor when nothing is selected |
| `harness/pi/extensions/haiku-compaction.ts` | an extension that summarizes every session, whatever its provider and model, with `claude-bridge/claude-haiku-5-5` at compaction, asking for about 2 to 5 thousand characters of what is still open, with finished work dropped and each reply capped at 4000 tokens, and returns nothing when Haiku is missing, fails, is cut off, or returns an empty reply or one that lacks its format's first heading or has fewer than half of its headings, so pi runs its own compaction, that lists after the summary every file read and every file modified, accumulating the file lists across compactions, that tells Haiku to keep in the summary every path still to be read, edited, or opened on one line per open item with its exact path or id and to drop only a path that was read and finished, keeping the standing write targets a brief names until the task ends even when no step on them is open, that shows Haiku each tool result from the turns before a compaction's kept tail as a stub with its size and the URLs the output held when the stub is shorter than the result, with pi trimming each result at 2000 characters, keeps a result of 100 characters or fewer whole, leaves an error and the split turn's own results unhidden, and that tells a Muse session to keep every URL with what it points to |

`compaction.modelOverrides` in `harness/pi/settings.json` sets when pi compacts a session on each model it names, and every other model keeps pi's default.
On a claude-bridge model it also sets how much of the newest conversation a compaction keeps verbatim.
`haikuCompaction.enabled` in the same file turns that Haiku summary off when `false`, and the summary stays on when the key is absent.
`retry.provider` in the same file retries a rate-limited or failed provider request inside the request before the turn fails.
`ctrl+x`, the key herdr sends an agent pane for Cmd+C, and `super+c` copy the fullscreen selection, and do nothing in the editor when there is none.
`harness/pi/keybindings.json` binds both keys to `app.message.copy`, and `harness/pi/extensions/copy-selection.ts` takes them first.
In the editor `app.message.copy` copies the last assistant message when nothing is selected, and shows an error when there is no such message, so the extension swallows both keys there.
Inside `/tree` and the other pickers both keys reach `app.message.copy`, which copies the highlighted entry.
`/copy` still copies the last assistant message.
`fullscreenCopyOnSelect` is `false` in the settings, so a selection reaches the clipboard only on one of these keys.
`defaultTools` adds pi's `codemode` tool to the tools a session starts with, and `codemode.mode` is `only`, so the model sees `codemode` alone in every Profile but `ollama-qwen`.
`ollama-qwen` is the one Profile without `codemode`: its `tools` list keeps `read`, `write`, `edit` and `bash`, so that model sees those four.
A directory opts back to the normal tools with a project `.pi/settings.json` holding `{"codemode": {"mode": "on"}}`.
pi discovers each extension under `~/.pi/agent/extensions/` on its own, so an extension linked there needs no line in the settings.

## Claude Code

`harness/claude-code/settings.json` holds Claude Code's settings and the hooks that run the Dispatcher at `~/.claude/skills-dispatch`.
Claude Code shows the model any one hook's context past 10,000 characters only as a preview, so the prompt hook appears in the Contract more than once.
The first prompt hook cuts the Rules into parts within that limit, and hands each later hook its part.

## Codex

`harness/codex/hooks.json` holds the hooks that run the Dispatcher at `~/.codex/skills-dispatch`.
Codex trusts a hook by its hash, so installing or changing the file also needs one pass through `/hooks` in Codex.

## no-mistakes

`bun run generate` writes the no-mistakes global config to `generated/no-mistakes/config.yaml` from `src/generate/no-mistakes-config.ts`, for the `$HOME` it runs under, and `bun run link` links `~/.no-mistakes/config.yaml` to it.
The schema knows only the fields no-mistakes reads, because no-mistakes refuses a config file with a field it does not know.
`agent_path_override.claude` and `agent_path_override.pi` point each agent at its matching Orc wrapper, `~/.orc/heavy/agents/claude` and `~/.orc/heavy/agents/pi`.
The generator expands `~` to the generating machine's `$HOME`.
Gate validation checks only the wrapper for `agent`, which is pi.
A missing pi wrapper fails gate validation instead of falling back to pi on `PATH`.
A missing claude wrapper fails only when a step dispatches claude.
`agent` and `agent_config.pi` run every step that `reviewer_chain` and `review_agents` do not name on Sonnet 5.5 at high on pi, which pi names `claude-bridge/claude-sonnet-5-5`.
`agent_config` takes no environment, so those steps run on the Claude account named by the no-mistakes daemon's own `CLAUDE_CONFIG_DIR`, or on `~/.claude` when the daemon has none.
In `reviewer_chain`, the review step tries Opus 5.5 first, then GPT-6.1 Sol.
pi names Sol `openai/gpt-6.1-sol`.
No entry carries a floor, so the review step moves to the next entry only after a usage limit.
The Opus entry sets `CLAUDE_CONFIG_DIR` to the first directory in `claudeConfigDirs` from [the skills config](config.md), relative to `$HOME`.
If the list is empty or absent, the entry leaves `CLAUDE_CONFIG_DIR` unset.
`review` holds one path instruction over every changed file that reviews added comments against comment discipline as warnings that never fix or block.
It flags a comment that restates its line or carries a measured number that will go stale, and it keeps a comment that gives a reason the code cannot show.
The review step runs at most two fix rounds, because `review.max_fix_rounds` is 2.
`review.defer_non_errors` is true, so later rounds fix only errors.
Deferred warnings and info findings are listed as PR follow-ups in `recorded.follow_ups`.
`review_agents.fixer_after_round` names Opus 5.5 as the fixer from round 2 with GPT-6.1 Sol as the alternate.
`test.ci_only` is true, so worker machines skip repository tests and GitHub CI runs them.
`test.evidence.cloudflare_pages.project` names the Cloudflare Pages project that keeps PR screenshots.
Every repository publishes to that project unless its trusted `.no-mistakes.yaml` sets the project to an empty string.
`bun run link` refuses a real `~/.no-mistakes/config.yaml` and leaves it as it was, so a config kept by hand is moved aside before the link replaces it.

## orc

`harness/orc/orchestrator.md` holds the rules for the orc chat orchestrator.
[The link map](links.md) says where `bun run link` puts it.

## Related topics

- [The link map](links.md)
- [How a Rule reaches a harness](how-a-rule-reaches-a-harness.md)
- [Glossary](glossary.md)
