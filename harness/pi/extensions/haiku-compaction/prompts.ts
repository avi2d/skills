export const SUMMARIZATION_SYSTEM_PROMPT = `You are a context summarization assistant. Your task is to read a conversation between a user and an AI assistant, then produce a structured summary following the exact format specified.

Do NOT continue the conversation. Do NOT respond to any questions in the conversation. ONLY output the structured summary.`;

export const HISTORY_SUMMARY_HEADINGS = [
  "Goal",
  "Constraints",
  "Open items",
  "Decisions in force",
  "Next",
  "Context to continue",
  "Finished",
] as const;

export const TURN_PREFIX_SUMMARY_HEADINGS = [
  "Original Request",
  "Still Open",
  "Context Needed to Continue",
] as const;

function escapeHeading(heading: string): string {
  return heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function hasRequiredHeadings(text: string, headings: readonly string[]): boolean {
  const matched = headings.map((heading) =>
    new RegExp(`^#{1,6}[\\t ]+${escapeHeading(heading)}(?:\\s|$)`, "mi").test(text),
  );
  return matched[0] === true && matched.filter((present) => present).length >= Math.ceil(headings.length / 2);
}

export function isHistorySummary(text: string): boolean {
  return hasRequiredHeadings(text, HISTORY_SUMMARY_HEADINGS);
}

export function isTurnPrefixSummary(text: string): boolean {
  return hasRequiredHeadings(text, TURN_PREFIX_SUMMARY_HEADINGS);
}

const KEEP_URLS = "Keep every URL that appears in the conversation, with what it points to. Never drop a URL.";

const SUMMARIZATION_PROMPT = `The messages above are a conversation to summarize. Rebuild a short context checkpoint summary from what is still OPEN, so another LLM can continue the work. Finished work lives in files and the PR, not in this summary, so do not carry it forward.

Use this EXACT format:

## ${HISTORY_SUMMARY_HEADINGS[0]}
[What the user is trying to accomplish, in one or two sentences.]

## ${HISTORY_SUMMARY_HEADINGS[1]}
- [Only constraints the person stated]
- [Or "(none)" when the person stated none]

## ${HISTORY_SUMMARY_HEADINGS[2]}
- [ ] [One line per open item with its exact path or id in backticks: each unanswered question, unkept promise, blocker, half-done action, or words of the person not yet written to a file. For a worker session also note its task, current step, open decisions, and PR URL, each with its path or id]
- [Or "(none)" when nothing is open]

## ${HISTORY_SUMMARY_HEADINGS[3]}
- **[Decision still in force]**: [One-line rationale. Drop anything superseded]
- [Or "(none)"]

## ${HISTORY_SUMMARY_HEADINGS[4]}
1. [The immediate next step only]

## ${HISTORY_SUMMARY_HEADINGS[5]}
- [Every exact path still to be read, edited, or opened from Open items and Next, with test and fixture files, skill files, and CI run ids. Drop a path only when its read is done and finished. With the PR URL when there is one and the last failing error verbatim when there is one]
- [Or "(none)"]

## ${HISTORY_SUMMARY_HEADINGS[6]}
[One line naming where finished work is recorded, such as the backlog or the PR.]

Keep the whole summary about 2-5 thousand characters. Shorter is better when nothing is open. Keep every exact path still to be read, edited, or opened and drop a path only when its read is done and finished. Keep the standing write targets a brief names, the status file, the inbox directory, and the report path, until the task ends even when no step on them is open. Preserve function names, PR URLs, and error messages. When a fact already lives in a file the conversation names, name the file path instead of restating its content.`;

const SUMMARIZATION_PROMPT_MUSE = `${SUMMARIZATION_PROMPT} ${KEEP_URLS}`;

const UPDATE_SUMMARIZATION_INSTRUCTIONS = `Rebuild the summary from what is still OPEN. RULES:
- Read the previous summary in <previous-summary> tags and keep each previous item unless the new messages show it is done, answered, merged or superseded.
- DROP anything now done, answered, merged, or superseded. Finished work gets one line under ## ${HISTORY_SUMMARY_HEADINGS[6]} naming where it lives, never a list of done items.
- ADD newly opened questions, promises, blockers, half-done work, and decisions still in force from the new messages.
- Keep the goal and the stated constraints, changing them only when the person changed them.
- Keep every exact path still to be read, edited, or opened, with test and fixture files, skill files, and CI run ids. Drop a path only when its read is done and finished. Keep PR URLs, function names, and the last failing error verbatim.
- Keep the whole summary about 2-5 thousand characters. Shorter is better when nothing is open.

Use this EXACT format:

## ${HISTORY_SUMMARY_HEADINGS[0]}
[What the user is trying to accomplish, in one or two sentences.]

## ${HISTORY_SUMMARY_HEADINGS[1]}
- [Only constraints the person stated]
- [Or "(none)" when the person stated none]

## ${HISTORY_SUMMARY_HEADINGS[2]}
- [ ] [One line per open item with its exact path or id in backticks: each unanswered question, unkept promise, blocker, half-done action, or words of the person not yet written to a file. For a worker session also note its task, current step, open decisions, and PR URL, each with its path or id]
- [Or "(none)" when nothing is open]

## ${HISTORY_SUMMARY_HEADINGS[3]}
- **[Decision still in force]**: [One-line rationale. Drop anything superseded]
- [Or "(none)"]

## ${HISTORY_SUMMARY_HEADINGS[4]}
1. [The immediate next step only]

## ${HISTORY_SUMMARY_HEADINGS[5]}
- [Every exact path still to be read, edited, or opened from Open items and Next, with test and fixture files, skill files, and CI run ids. Drop a path only when its read is done and finished. With the PR URL when there is one and the last failing error verbatim when there is one]
- [Or "(none)"]

## ${HISTORY_SUMMARY_HEADINGS[6]}
[One line naming where finished work is recorded, such as the backlog or the PR.]

Keep the whole summary about 2-5 thousand characters. Shorter is better when nothing is open. Keep every exact path still to be read, edited, or opened and drop a path only when its read is done and finished. Keep the standing write targets a brief names, the status file, the inbox directory, and the report path, until the task ends even when no step on them is open. Preserve function names, PR URLs, and error messages. When a fact already lives in a file the conversation names, name the file path instead of restating its content.`;

const UPDATE_SUMMARIZATION_INSTRUCTIONS_MUSE = `${UPDATE_SUMMARIZATION_INSTRUCTIONS} ${KEEP_URLS}`;

const UPDATE_SUMMARIZATION_PROMPT = `The messages above are NEW conversation messages to incorporate into the existing summary provided in <previous-summary> tags.

${UPDATE_SUMMARIZATION_INSTRUCTIONS}`;

const UPDATE_SUMMARIZATION_PROMPT_MUSE = `The messages above are NEW conversation messages to incorporate into the existing summary provided in <previous-summary> tags.

${UPDATE_SUMMARIZATION_INSTRUCTIONS_MUSE}`;

const TURN_PREFIX_SUMMARIZATION_PROMPT = `The messages above are earlier context from an ongoing conversation. Later messages are stored separately and do not need to be reconstructed.

Create a short checkpoint of the user request and the work still open above. This checkpoint will be placed before the later messages so the conversation can continue with the necessary context.

## ${TURN_PREFIX_SUMMARY_HEADINGS[0]}
[What did the user ask for?]

## ${TURN_PREFIX_SUMMARY_HEADINGS[1]}
[One line per open question, promise, blocker, and half-done work visible above, each with its exact path or id in backticks]

## ${TURN_PREFIX_SUMMARY_HEADINGS[2]}
[Every exact path still to be read, edited, or opened above, with test and fixture files, skill files, and CI run ids. Drop a path only when its read is done and finished. With the PR URL when there is one and the last failing error verbatim when there is one]

Keep the whole checkpoint about 2-5 thousand characters. Only summarize information explicitly present above. Do not infer or recreate later messages. Keep the standing write targets a brief names, the status file, the inbox directory, and the report path, until the task ends even when no step on them is open. When a fact already lives in a file the conversation names, name the file path instead of restating its content.`;

const TURN_PREFIX_SUMMARIZATION_PROMPT_MUSE = `${TURN_PREFIX_SUMMARIZATION_PROMPT} ${KEEP_URLS}`;

export function historyPromptOf(
  conversation: string,
  previousSummary: string | undefined,
  customInstructions: string | undefined,
  keepUrls = false,
): string {
  let base = previousSummary
    ? keepUrls
      ? UPDATE_SUMMARIZATION_PROMPT_MUSE
      : UPDATE_SUMMARIZATION_PROMPT
    : keepUrls
      ? SUMMARIZATION_PROMPT_MUSE
      : SUMMARIZATION_PROMPT;
  if (customInstructions) base = `${base}\n\nAdditional focus: ${customInstructions}`;
  let prompt = `<conversation>\n${conversation}\n</conversation>\n\n`;
  if (previousSummary) prompt += `<previous-summary>\n${previousSummary}\n</previous-summary>\n\n`;
  return prompt + base;
}

export function turnPrefixPromptOf(conversation: string, keepUrls = false): string {
  const instructions = keepUrls ? TURN_PREFIX_SUMMARIZATION_PROMPT_MUSE : TURN_PREFIX_SUMMARIZATION_PROMPT;
  return `# Conversation\n${conversation}\n\n# Instructions\n${instructions}`;
}
