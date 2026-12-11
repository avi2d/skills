---
name: dispatch-agents
description: "Dispatch a person's message to agents in herdr: split it into independent tasks, pick each task's model from agent-dispatch's rules and the current quota, and start one pi agent per task, bound to this session or in a tab of its own. Use when a person asks to dispatch, delegate or hand out work to agents."
kind: skill
source: local
harnesses: [pi, claude-code, codex]
---
# Dispatch agents

A **task** is one piece of the person's message that an agent can finish and report on without waiting for another piece.
This skill starts exactly one agent per task and does none of the tasks itself.
`hc --skill` and `herdr-app --skill` are the manuals for the commands below.

## 1. Split the message into tasks

1. List the tasks in the person's message.
   Work that edits the same files, or needs another task's result before it can start, stays one task.
1. Name each task with 1 to 32 characters from `a-z`, `0-9`, `-` and `_`, because the name becomes the terminal's name.
1. Read the **flag**.
   The agents are **bound** when the message asks for that in any language, such as "bound", "as children" or "привязанные".
   Otherwise they are **unbound**.
1. When you cannot tell whether two requests are one task or two, ask the person before starting anything.

Done when every request in the message belongs to exactly one task.

## 2. Pick each task's model

The rules live in the repository `avi2d/agent-dispatch`.
Read them through its CLI, from a clone of its default branch, so the rules and the quota logic keep one source.

1. Get the clone:

   ```sh
   gh repo clone avi2d/agent-dispatch /tmp/dispatch-agents/agent-dispatch -- --depth 1 || git -C /tmp/dispatch-agents/agent-dispatch pull --ff-only
   ```

   If both fail, start nothing and give the person the error.
   Below, `dispatch` stands for `bun /tmp/dispatch-agents/agent-dispatch/src/cli.ts`.
1. The project is the folder in `/tmp/dispatch-agents/agent-dispatch/projects` named for the repository the task works in, and `maracuya_bots_backend` when there is none.
1. Run `dispatch rules --project <project>`.
   It prints each rule's `id` and `when`.
   Give each task the first rule whose `when` fits it.
   A task that no rule fits gets no `--rule`, which takes the default list.
1. Run `dispatch pick-model --project <project> --rule <id>` for each task.
   It reads `subquo read --json` and walks the rule's `use` list in order: the first candidate whose account has quota above its floor is `picked`, with its `model` and `effort`, and every earlier one is in `skipped` with its reason.
   - Exit code 2 means no candidate has quota: start nothing for that task, and give the person the `skipped` reasons.
   - `"approval": "person"` in the output means the person approves that task before it starts.
1. Check that pi takes the model: `pi --list-models <model>` prints a row whose provider and model are the two halves of the id.
   The rules name models as `<provider>/<model>` in pi's own providers, `claude-bridge`, `openai` and `opencode-go`, so the id passes to `--model` unchanged.
   When pi prints no such row, start nothing for that task and tell the person which id agent-dispatch has to change.

Done when every task has a model and an effort from `picked`, or a reason it will not start.

## 3. Write each task's worktree and brief

A task that changes files works in a worktree of its own, under `~/.avi2d/worktrees` rather than beside the repository:

```sh
git -C <repo> fetch origin
git -C <repo> worktree add ~/.avi2d/worktrees/<name>/<task> -b <type>/<task> origin/<base>
```

`<repo>` is the repository's main checkout, `<name>` is the last part of its path, `<type>` is the conventional commit type of the change, such as `feat` or `fix`, and `<base>` is the default branch unless the person names another.
A task that only reads, such as research, runs in `<repo>` with no worktree.

Write the brief to `/tmp/dispatch-agents/<task>.md`, outside the worktree so it is never committed.
The brief stands on its own, because the agent never saw this conversation.
It holds:

- the repository, the worktree and its branch, and that the agent works only there;
- the task in the person's words, with every detail they gave;
- the checks to run before reporting, from the repository's `AGENTS.md`;
- that the agent starts no other agents;
- how to report.
  A bound agent runs `hc send <your terminal> "<result or blocker>"` when done or stuck, with your `$HC_TERMINAL_ID` written out, because the agent's own variable holds its own address.
  An unbound agent writes its report in its own tab, where the person reads it.

Done when each task has a brief, and each task that changes files has a worktree on a new branch.

## 4. Start the agents

A bound agent is a child of your terminal: it ends when you end, and herdr shows it under your terminal.

```sh
hc run --bg --name <task> --cwd <worktree> pi --model <model> --thinking <effort> @/tmp/dispatch-agents/<task>.md
```

An unbound agent has no parent, keeps running after this session ends, and gets a tab in your space:

```sh
space=$(hc get "$HC_TERMINAL_ID" | jq -r '.labels["herdr.space"]')
herdr-app do tab.new --space "$space" --name "<task>" --folder <worktree> --argv '["pi","--model","<model>","--thinking","<effort>","@/tmp/dispatch-agents/<task>.md"]' --focus false
```

`tab.new` prints the new tab and terminal.
For each agent, `hc get <terminal>` shows it `live`, with `parent` set to your terminal when bound and `null` when unbound, and `hc read <terminal> --lines 20` shows pi working on the brief.

Done when every task that was to start has a live agent on its brief.

## 5. Report

Give the person one line per task: the task, the rule, the model and effort, the worktree and branch, and the terminal or the tab.
Then list each task that did not start, with its reason.

Bound agents report to you.
Wait for them with `hc wait --children all`, one wait per tool call, read each result yourself, and pass it to the person.
