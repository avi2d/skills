const TEST_TARGET = /^(?:tests?|.+[-_:./]tests?|tests?[-_:.].+|.+Tests?)$/;
const ONLY_TEST = /^test$/;
const MAKE_TARGET = new RegExp(`${TEST_TARGET.source}|^check$`);
const MAVEN_PHASE = new RegExp(`${TEST_TARGET.source}|^(?:integration-test|verify|package|install|deploy)$`);
const GRADLE_TASK = new RegExp(`${TEST_TARGET.source}|^(?:check|build)$`);
const SBT_TASK = /^(?:test\w*|\w+:test\w*)(?:\s|$)/;

const VALUE_FLAGS = new Set([
  "-C", "-f", "--file", "--makefile", "-o", "-W", "-I", "--include-dir", "-x", "--exclude-task",
  "-p", "--project", "-t", "--taskfile", "--justfile", "-d", "--dir", "--directory",
]);

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

export const MAKES = new Set(["make", "gmake"]);

const TARGETS: ReadonlyMap<string, RegExp> = new Map([
  ["make", MAKE_TARGET],
  ["gmake", MAKE_TARGET],
  ["just", TEST_TARGET],
  ["task", TEST_TARGET],
  ["rake", TEST_TARGET],
  ["mise", TEST_TARGET],
  ["mvn", MAVEN_PHASE],
  ["mvnw", MAVEN_PHASE],
  ["gradle", GRADLE_TASK],
  ["gradlew", GRADLE_TASK],
  ["sbt", SBT_TASK],
  ["dotnet", ONLY_TEST],
  ["swift", ONLY_TEST],
  ["mix", ONLY_TEST],
  ["lein", ONLY_TEST],
  ["flutter", ONLY_TEST],
  ["dart", ONLY_TEST],
  ["zig", ONLY_TEST],
]);

export function operands(words: readonly string[]): string[] {
  const found: string[] = [];
  for (let at = 1; at < words.length; at += 1) {
    const word = words[at] ?? "";
    if (VALUE_FLAGS.has(word)) at += 1;
    else if (!word.startsWith("-") && !ASSIGNMENT.test(word)) found.push(word);
  }
  return found;
}

function flagValues(words: readonly string[], flags: readonly string[]): string[] {
  return words.flatMap((word, at) => (flags.includes(word) ? [words[at + 1] ?? ""] : []));
}

function skipsTests(tool: string, words: readonly string[]): boolean {
  if (tool === "mvn" || tool === "mvnw") return words.some((word) => /^-D(?:skipTests(?:=true)?|maven\.test\.skip=true)$/.test(word));
  if (tool === "gradle" || tool === "gradlew") return flagValues(words, ["-x", "--exclude-task"]).includes("test");
  return false;
}

export function taskRunsTests(words: readonly string[]): boolean {
  const tool = words[0] ?? "";
  const targets = TARGETS.get(tool);
  if (targets === undefined) return false;
  const named = operands(words).filter((operand) => targets.test(operand));
  if (named.length === 0) return false;
  if (!skipsTests(tool, words)) return true;
  return named.some((operand) => TEST_TARGET.test(operand));
}

export function makefileOption(words: readonly string[]): string | undefined {
  return flagValues(words, ["-f", "--file", "--makefile"]).at(-1);
}

type MakeRule = { prerequisites: string[]; recipe: string[] };

const RULE_LINE = /^([^\s#:=][^:=]*?)\s*::?(?!=)\s*(.*)$/;

function logicalLines(text: string): string[] {
  return text.replace(/\\\r?\n/g, " ").split(/\r?\n/);
}

function recipeLine(line: string): string {
  return line.replace(/^\t[@+\-\s]*/, "").replace(/\$[({]MAKE[)}]/g, "make");
}

function startRule(rules: Map<string, MakeRule>, order: string[], line: string): MakeRule[] | undefined {
  const match = RULE_LINE.exec(line);
  if (match === null) return undefined;
  const [names = "", rest = ""] = [match[1], match[2]];
  const [prerequisites = "", inline] = rest.split(/;(.*)/s);
  return names.split(/\s+/).filter(Boolean).map((name) => {
    const rule = rules.get(name) ?? { prerequisites: [], recipe: [] };
    rule.prerequisites.push(...prerequisites.split(/\s+/).filter(Boolean));
    if (inline !== undefined && inline.trim() !== "") rule.recipe.push(inline.trim());
    if (!rules.has(name)) order.push(name);
    rules.set(name, rule);
    return rule;
  });
}

function parseMakefile(text: string): { rules: Map<string, MakeRule>; first: string | undefined } {
  const rules = new Map<string, MakeRule>();
  const order: string[] = [];
  let open: MakeRule[] = [];
  for (const line of logicalLines(text)) {
    if (line.startsWith("\t")) {
      for (const rule of open) rule.recipe.push(recipeLine(line));
      continue;
    }
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    open = startRule(rules, order, line) ?? [];
  }
  return { rules, first: order.find((name) => !name.startsWith(".")) };
}

export function makeRecipes(text: string, targets: readonly string[]): string {
  const { rules, first } = parseMakefile(text);
  const pending = targets.length > 0 ? [...targets] : first === undefined ? [] : [first];
  const visited = new Set<string>();
  const recipes: string[] = [];
  for (let target = pending.pop(); target !== undefined; target = pending.pop()) {
    if (visited.has(target)) continue;
    visited.add(target);
    const rule = rules.get(target);
    if (rule === undefined) continue;
    recipes.push(...rule.recipe);
    pending.push(...rule.prerequisites);
  }
  return recipes.join("\n");
}
