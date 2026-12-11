---
name: dispatch-agents
description: "Dispatch a person's message to agents in herdr: split it into independent tasks, pick each task's model from the dispatch map and the current quota, and start one pi agent per task, on this machine or another one hc reaches, bound to this session or in a tab of its own. Use when a person asks to dispatch, delegate or hand out work to agents, or to list or start Linear issues."
kind: skill
source: local
harnesses: [pi, claude-code, codex]
---
# Dispatch agents

A **task** is one piece of the person's message that an agent can finish and report on without waiting for another piece.
This skill starts exactly one agent per task and does none of the tasks itself.
`hc --skill` and `herdr-app --skill` are the manuals for the commands below.

## 1. Split the message into tasks

1. When the message is about Linear issues, read them first with `linear`, which stands for `bun run --cwd <skills checkout> --silent linear`, where the checkout is `git -C <the folder this SKILL.md is in> rev-parse --show-toplevel`.
   - `linear issues <each identifier or URL>` reads issues named by an identifier such as `ENG-123` or by an issue URL.
   - `linear project "<project name>"` reads a project's open issues, most urgent first.

   Both print each issue's title, description, URL, priority, state, team, project, labels and `branch`, and read the key from `LINEAR_API_KEY`.
   They also print the project's `links`, each with `checkouts`: the folders under `~/Projects` whose `origin` is the repository the link names.
   When it fails, start nothing for those issues and give the person its message.
   When the person only asked to see issues, show one line per issue with its identifier, priority, state and title, and start nothing until they say which to start.
   When the person picks issues by a word rather than by identifier, such as "the priority ones", and the word does not name one value of a field, such as `Urgent` priority or the `Todo` state, show the issues you read it as and start nothing until they confirm.
1. List the tasks in the person's message, each issue read above counting as one.
   Work that edits the same files, or needs another task's result before it can start, stays one task.
1. Name each task with its Linear issue identifier, such as `ENG-123`, because the name becomes the brief's file and the bound agent's terminal name or the unbound agent's tab name, and the hook only runs a launch that names an issue.
   A task with no issue starts nothing until the person names its issue.
1. Read the **flag**.
   The agents are **bound** when the message asks for that in any language, such as "bound", "as children" or "привязанные".
   Otherwise they are **unbound**.
1. Read each task's **machine**.
   A task runs on another machine when the message names one that `hc machine ls` lists, such as "on <machine>" or "на <machine>".
   Otherwise it runs on this one.
   When the message names a machine that list lacks, ask the person before starting anything.
1. When you cannot tell whether two requests are one task or two, ask the person before starting anything.

Done when every request in the message belongs to exactly one task.

## 2. Pick each task's model

The rules are in [dispatch-map.json](dispatch-map.json), one map for every project.
`bun run model-pick` in the skills checkout reads them, so the rules and the quota walk keep one source.
It reads the quota from [subquo](https://github.com/avi2d/subquo), which has to be on `PATH`.
When it says `subquo is not on PATH`, start nothing and tell the person to install subquo.

1. Find the checkout: `git -C <the folder this SKILL.md is in> rev-parse --show-toplevel`.
   Below, `model-pick` stands for `bun run --cwd <that checkout> --silent model-pick`.
1. Run `model-pick pick --task '<the issue title and description>' --for-brief /tmp/dispatch-agents/<ID>.md` for each task, with `<ID>` the issue identifier, such as `ENG-123`.
   The pick records its model, effort and time beside the brief, and the hook only runs a launch matching that record for that issue.
   Single quotes pass the backticks and `$` of an issue's text to Jev as written, where double quotes would run them; write each `'` in the task as `'\''`.
   It asks the classifier Jev which rule's `when` fits the task, with `default` when none fits, and sends it the task text and the rules.
   - Exit code 0 and `"ruleBy": "jev"`: Jev chose `rule` with a `confidence` at or above the map's threshold, and the output already holds the pick.
   - Exit code 3 and `"ruleBy": "agent"`: Jev was unsure or unavailable, and `reason` says which. You choose the rule.
     Run `model-pick rules`, which prints each rule's `id` and `when`.
     Weigh Jev's `candidates` first, give the task the first rule whose `when` fits it, then run `model-pick pick --rule <id> --for-brief /tmp/dispatch-agents/<ID>.md`.
     A task that no rule fits takes `model-pick pick` with no rule flag and the same `--for-brief`, which walks the default list.
1. Read the pick.
   `model-pick` reads `subquo read --json` and walks the rule's `use` list in order: the first candidate whose account has quota above its floor is `picked`, with its `model` and `effort`, and every earlier one is in `skipped` with its reason.
   - Exit code 2 means no candidate has quota: start nothing for that task, and give the person the `skipped` reasons.
   - `"approval": "person"` in the output means the person approves that task before it starts.
1. Check that pi takes the model on the task's machine: `pi --list-models <model>`, or `hc exec --on <machine> pi --list-models <model>` for another machine, prints a row whose provider and model are the two halves of the id.
   `model-pick` reads the quota on this machine, so it holds only for accounts the other machine's pi is logged in to.
   The map names models as `<provider>/<model>` in pi's own providers, `claude-bridge`, `openai` and `opencode-go`, so the id passes to `--model` unchanged.
   When pi prints no such row, start nothing for that task and tell the person which id the map has to change.

Done when every task has a model and an effort from `picked`, or a reason it will not start.

## 3. Write each task's worktree and brief

A task that changes files works in a worktree of its own, under `~/.avi2d/worktrees` rather than beside the repository:

```sh
git -C <repo> fetch origin
git -C <repo> worktree add --no-track ~/.avi2d/worktrees/<name>/<task> -b <type>/<task> origin/<base>
```

`<repo>` is the repository's main checkout, `<name>` is the last part of its path, `<type>` is the conventional commit type of the change, such as `feat` or `fix`, and `<base>` is the default branch unless the person names another.
`--no-track` keeps `origin/<base>` from becoming the task branch's upstream, which `git pull`, `git push` and `git status` would otherwise aim at.
A task that only reads, such as research, runs in `<repo>` with no worktree.
A task from a Linear issue takes the issue's `branch` in place of `<type>/<task>`, so Linear links the pull request to the issue.

A task from a Linear issue finds `<repo>` in this order, because an issue can name its repository and a project names its repositories in its Resources:

1. A `Repository:` line in the issue's description names it, as a folder or as one of the issue's `links`.
   When that folder does not exist, start nothing for that issue and ask the person.
1. Otherwise, when one link has `checkouts`, `<repo>` is its checkout.
   When it has several, take the one whose folder name is the last part of the link's URL, and otherwise ask the person.
1. Otherwise, when several links have `checkouts`, ask the person which one.
1. When no link has `checkouts`, start nothing for that issue.
   Ask the person where its repository is, and suggest adding the repository's URL to the project's Resources in Linear.

Your file tools and `git -C` reach only this machine. For a task on another machine:

- `<repo>` is that machine's checkout, at the repository's path under your home rewritten under that machine's home, from `hc exec --on <machine> printenv HOME`.
  When `hc exec --on <machine> git -C <repo> remote get-url origin` does not print the origin of this machine's checkout, start nothing for that task and ask the person where the checkout is.
- Run the two `git` commands through `hc exec --on <machine>`, and write every path from that home, because `hc run --cwd` does not expand `~`.
- Write the brief there with `hc file write --on <machine> /tmp/dispatch-agents/<ID>.md`, which takes the text on standard input.

Write the brief to `/tmp/dispatch-agents/<ID>.md`, outside the worktree so it is never committed.
The brief stands on its own, because the agent never saw this conversation.
It holds:

- the repository, the worktree and its branch, and that the agent works only there;
- the task in the person's words, with every detail they gave, and for a Linear issue its URL, title and description;
- the checks to run before reporting, from the repository's `AGENTS.md`;
- that the agent starts no other agents;
- how to report.
  A bound agent runs `hc send "$(hc get "$HC_TERMINAL_ID" | jq -r .parent)" "<result or blocker>"` when done or stuck.
  Its parent is your terminal, and on another machine the parent's address carries this machine's name, which `$HC_TERMINAL_ID` alone would lack.
  An unbound agent writes its report in its own tab, where the person reads it.

Done when each task has a brief, and each task that changes files has a worktree on a new branch.

## 4. Start the agents

A bound agent is a child of your terminal: it ends when you end, and the terminal app shows it under your terminal.

```sh
hc run --bg --name <task> --cwd <worktree> pi --model <model> --thinking <effort> @/tmp/dispatch-agents/<ID>.md
```

An unbound agent has no parent, keeps running after this session ends, and gets a tab in your space:

```sh
t=$HC_TERMINAL_ID space=
while [ -z "$space" ] && [ -n "$t" ]; do
  space=$(hc get "$t" | jq -r '.labels["herdr.space"] // empty')
  t=$(hc get "$t" | jq -r '.parent // empty')
done
herdr-app do tab.new --space "$space" --name "<task>" --folder <worktree> --argv '["pi","--model","<model>","--thinking","<effort>","@/tmp/dispatch-agents/<ID>.md"]' --focus false
```

A terminal that `hc run` started has no space label, so the loop takes the space of the nearest parent that has one.
When `space` is still empty, start nothing unbound and ask the person whether to start the agents bound.

On another machine, a bound agent takes the same `hc run` with `--on <machine>`.
An unbound agent there gets a tab in a space on that machine, because a space and its tabs live on one machine.
Find the space whose machine and folder match:

```sh
herdr-app ls | jq -r --arg m <machine> --arg f <repo> '.spaces[] | select(.machine == $m and .folder == $f) | .id'
```

With an id, run the `tab.new` above with `--space <id>`.
With none, `herdr-app do space.new --machine <machine> --name "<name>" --folder <repo> --tab "<task>" --argv '["pi","--model","<model>","--thinking","<effort>","@/tmp/dispatch-agents/<ID>.md"]' --focus false` starts the agent as the first tab of a new space, and later tasks for that machine take `tab.new` in it.

`tab.new` prints the new tab and terminal.
For each agent, `hc get <terminal>` shows it `live`, with `parent` set to your terminal when bound and `null` when unbound, and `hc read <terminal> --lines 20` shows pi working on the brief.
An unbound agent's terminal shows `name` as `null`, because `tab.new` names the tab, which its `where` label ends with.

Done when every task that was to start has a live agent on its brief.

## 5. Report

Give the person one line per task: the task, the machine, the rule and who chose it, Jev with its confidence or you, the model and effort, the worktree and branch, and the terminal or the tab.
Then list each task that did not start, with its reason.

Bound agents report to you.
Wait for them with `hc wait --children all`, which counts agents on other machines too, one wait per tool call, read each result yourself, and pass it to the person.
