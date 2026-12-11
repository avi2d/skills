import { describe, expect, test } from "bun:test";
import { AGENT_LAUNCH_LINE, refuseAgentLaunch } from "../../src/dispatcher/agent-launch";

const HANDWRITTEN = 'hc run --bg --name survey --cwd ~/projects/app pi --model claude-bridge/claude-opus-5-5 --thinking high "survey the auth flow"';

const refused = (command: string): string => {
  const lines: string[] = [];
  const refusal = refuseAgentLaunch(command, (line) => lines.push(line));
  expect(lines).toEqual([AGENT_LAUNCH_LINE]);
  return refusal ?? expect.unreachable(`${command} started an agent past the hook`);
};

describe("a hand-written agent launch", () => {
  test.each([
    HANDWRITTEN,
    "hc run --on winbox --bg --name t --cwd /home/u/app pi --model openai/gpt-6-luna --thinking medium @/tmp/notes.md",
    "hc run --bg --name t --cwd w pi 'do the thing'",
    "hc run --cwd w -- pi --model x/y 'do it'",
    "hc run --name=t --cwd=w pi --model x/y 'do it'",
    "hc run FOO=1 --bg --name t pi --model x/y 'do it'",
    "hc exec --on winbox pi --model claude-bridge/claude-opus-5-5 --thinking high @/tmp/x.md",
    "git status && hc run --bg --name t pi --model x/y 'do it'",
    "herdr-app do tab.new --space s --name t --folder w --argv '[\"pi\",\"--model\",\"openai/gpt-6-luna\",\"--thinking\",\"medium\",\"do the task\"]' --focus false",
    "herdr-app do space.new --machine winbox --name m --folder r --tab t --argv '[\"pi\",\"--model\",\"x/y\",\"task\"]'",
    "pi --model openai/gpt-6-luna 'do it' &",
    "pi --model=x/y 'do it' &",
    "nohup pi --model x/y 'do it' &",
  ])("%s is refused, so quota never goes to a model no pick chose", (command) => {
    expect(refused(command)).toContain("dispatch-agents");
    expect(refused(command)).toContain("model-pick");
  });
});

describe("the skill's own launches", () => {
  test.each([
    "hc run --bg --name t --cwd /tmp/w pi --model openai/gpt-6-luna --thinking medium @/tmp/dispatch-agents/t.md",
    "hc run --on winbox --bg --name t --cwd /home/u/w pi --model x/y --thinking high @/tmp/dispatch-agents/t.md",
    "herdr-app do tab.new --space s --name t --folder w --argv '[\"pi\",\"--model\",\"x/y\",\"--thinking\",\"high\",\"@/tmp/dispatch-agents/t.md\"]' --focus false",
    "herdr-app do space.new --machine m --name n --folder r --tab t --argv '[\"pi\",\"--model\",\"x/y\",\"@/tmp/dispatch-agents/t.md\"]'",
  ])("%s carries the skill's brief, so the hook never blocks the path it names", (command) => {
    expect(refuseAgentLaunch(command)).toBeUndefined();
  });
});

describe("what starts no agent", () => {
  test.each([
    "pi --list-models claude-bridge/claude-opus-5-5",
    "hc exec --on winbox pi --list-models claude-bridge/claude-opus-5-5",
    "pi --help",
    "hc run --help",
    "hc run --bg --name t --cwd w npm test",
    "hc run reviewer 'review src/x.rs'",
    "hc get t",
    "hc send t5 'done'",
    "hc machine ls",
    "herdr-app ls",
    "herdr-app do tab.new --space s --name t --folder w --argv '[\"npm\",\"test\"]'",
    "echo 'hc run --bg pi --model x/y nope'",
    "echo hi &",
  ])("%s is no agent launch, so it runs as it is", (command) => {
    expect(refuseAgentLaunch(command)).toBeUndefined();
  });

  test("a foreground pi call is outside the background launches the hook catches, so it runs as it is", () => {
    expect(refuseAgentLaunch("pi 'quick question'")).toBeUndefined();
    expect(refused("pi --model x/y 'do it' &")).toContain("dispatch-agents");
  });

  test("a && join is no background, so only the lone & after pi is refused", () => {
    expect(refuseAgentLaunch("pi --model x/y 'a' && pi --model x/y 'b'")).toBeUndefined();
    expect(refused("pi --model x/y 'a' && pi --model x/y 'b' &")).toContain("dispatch-agents");
  });

  test("an &> redirect is no background, so it runs as it is", () => {
    expect(refuseAgentLaunch("pi --model x/y 'a' &> out.txt")).toBeUndefined();
  });
});
