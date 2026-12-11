import { describe, expect, test } from "bun:test";
import { AGENT_LAUNCH_LINE, refuseAgentLaunch } from "../../src/dispatcher/agent-launch";
import { RECORD_FRESH_MS, recordJson, recordPath } from "../../src/dispatcher/pick-record";

const NOW = 1800000000000;
const MODEL = "claude-bridge/claude-opus-5-5";
const EFFORT = "high";
const OTHER_MODEL = "openai/gpt-6-luna";
const BRIEF = "/tmp/dispatch-agents/ENG-123.md";

const files = (entries: Record<string, string>, now: number = NOW) => ({
  readFile: (path: string): string | undefined => entries[path],
  now,
});

const recorded = (model: string, effort: string, time: number): Record<string, string> => ({
  [recordPath(BRIEF)]: recordJson({ model, effort, time }),
});

const refused = (command: string, entries: Record<string, string> = {}, now: number = NOW): string => {
  const lines: string[] = [];
  const refusal = refuseAgentLaunch(command, (line) => lines.push(line), files(entries, now));
  expect(lines).toEqual([AGENT_LAUNCH_LINE]);
  return refusal ?? expect.unreachable(command + " started an agent past the hook");
};

describe("a hand-written agent launch", () => {
  const HANDWRITTEN =
    "hc run --bg --name survey --cwd ~/projects/app pi --model " + MODEL + " --thinking " + EFFORT + " \"survey the auth flow\"";

  test.each([
    HANDWRITTEN,
    "hc run --on winbox --bg --name t --cwd /home/u/app pi --model " + OTHER_MODEL + " --thinking medium @/tmp/notes.md",
    "hc run --bg --name t --cwd w pi 'do the thing'",
    "hc exec --on winbox pi --model " + MODEL + " --thinking " + EFFORT + " @/tmp/x.md",
    "git status && hc run --bg --name t pi --model " + MODEL + " --thinking " + EFFORT + " 'do it'",
    "herdr-app do tab.new --space s --name t --folder w --argv '[\"pi\",\"--model\",\"" + OTHER_MODEL + "\",\"--thinking\",\"medium\",\"do the task\"]' --focus false",
    "pi --model " + OTHER_MODEL + " 'do it' &",
    "nohup pi --model " + MODEL + " 'do it' &",
  ])("%s is refused without a recorded pick, and the refusal names the skill but not the record's path", (command) => {
    const refusal = refused(command);
    expect(refusal).toContain("dispatch-agents");
    expect(refusal).toContain("model-pick");
    expect(refusal).not.toContain("/tmp/dispatch-agents");
  });
});

describe("a launch naming a brief with no matching record", () => {
  const launch = (model: string, effort: string): string =>
    "hc run --bg --name t --cwd /tmp/w pi --model " + model + " --thinking " + effort + " @" + BRIEF;

  test("a brief whose name is no issue refuses the launch, even with a matching record", () => {
    const notes = "/tmp/dispatch-agents/notes.md";
    const command = "hc run --bg --name t --cwd /tmp/w pi --model " + MODEL + " --thinking " + EFFORT + " @" + notes;
    const entries = { [recordPath(notes)]: recordJson({ model: MODEL, effort: EFFORT, time: NOW }) };
    expect(refused(command, entries)).toContain("dispatch-agents");
  });

  test("a brief with no record refuses the launch, so a file at the path proves nothing", () => {
    expect(refused(launch(MODEL, EFFORT), {})).toContain("dispatch-agents");
  });

  test("a record for another model refuses the launch, so the brief alone never authorizes", () => {
    expect(refused(launch(MODEL, EFFORT), recorded(OTHER_MODEL, EFFORT, NOW))).toContain("dispatch-agents");
  });

  test("a record for another effort refuses the launch, so thinking is checked with the model", () => {
    expect(refused(launch(MODEL, EFFORT), recorded(MODEL, "medium", NOW))).toContain("dispatch-agents");
  });

  test("a stale record refuses the launch, so a day-old quota never authorizes", () => {
    expect(refused(launch(MODEL, EFFORT), recorded(MODEL, EFFORT, NOW - RECORD_FRESH_MS - 1))).toContain("dispatch-agents");
  });

  test("an unreadable record refuses the launch, so a broken file is no pass", () => {
    expect(refused(launch(MODEL, EFFORT), { [recordPath(BRIEF)]: "not json{" })).toContain("dispatch-agents");
  });

  test("a launch with no model refuses the launch, so the record has nothing to match", () => {
    expect(refused("hc run --bg --name t pi --thinking " + EFFORT + " @" + BRIEF, recorded(MODEL, EFFORT, NOW))).toContain(
      "dispatch-agents",
    );
  });

  test("a launch with no effort refuses the launch, so the record has nothing to match", () => {
    expect(refused("hc run --bg --name t pi --model " + MODEL + " @" + BRIEF, recorded(MODEL, EFFORT, NOW))).toContain(
      "dispatch-agents",
    );
  });
});

describe("a launch matching its recorded pick", () => {
  test.each([
    "hc run --bg --name t --cwd /tmp/w pi --model " + MODEL + " --thinking " + EFFORT + " @" + BRIEF,
    "hc run --on winbox --bg --name t --cwd /home/u/w pi --model " + MODEL + " --thinking " + EFFORT + " @" + BRIEF,
    "herdr-app do tab.new --space s --name t --folder w --argv '[\"pi\",\"--model\",\"" + MODEL + "\",\"--thinking\",\"" + EFFORT + "\",\"@" + BRIEF + "\"]' --focus false",
    "herdr-app do space.new --machine m --name n --folder r --tab t --argv '[\"pi\",\"--model\",\"" + MODEL + "\",\"--thinking\",\"" + EFFORT + "\",\"@" + BRIEF + "\"]'",
    "pi --model " + MODEL + " --thinking " + EFFORT + " @" + BRIEF + " &",
  ])("%s runs, so the hook never blocks the path it names", (command) => {
    expect(refuseAgentLaunch(command, undefined, files(recorded(MODEL, EFFORT, NOW)))).toBeUndefined();
  });

  test("a record from this morning still authorizes at night, so only older than a day refuses", () => {
    const command = "hc run --bg --name t pi --model " + MODEL + " --thinking " + EFFORT + " @" + BRIEF;
    const entries = recorded(MODEL, EFFORT, NOW - RECORD_FRESH_MS);
    expect(refuseAgentLaunch(command, undefined, files(entries))).toBeUndefined();
  });
});

describe("what starts no agent", () => {
  test.each([
    "pi --list-models " + MODEL,
    "hc exec --on winbox pi --list-models " + MODEL,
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
    expect(refuseAgentLaunch(command, undefined, files({}))).toBeUndefined();
  });

  test("a foreground pi call is outside the background launches the hook catches, so it runs as it is", () => {
    expect(refuseAgentLaunch("pi 'quick question'", undefined, files({}))).toBeUndefined();
    expect(refused("pi --model x/y 'do it' &")).toContain("dispatch-agents");
  });

  test("a && join is no background, so only the lone & after pi is refused", () => {
    expect(refuseAgentLaunch("pi --model x/y 'a' && pi --model x/y 'b'", undefined, files({}))).toBeUndefined();
    expect(refused("pi --model x/y 'a' && pi --model x/y 'b' &")).toContain("dispatch-agents");
  });

  test("an &> redirect is no background, so it runs as it is", () => {
    expect(refuseAgentLaunch("pi --model x/y 'a' &> out.txt", undefined, files({}))).toBeUndefined();
  });
});
