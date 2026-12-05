import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function prFormatAgent(pi: ExtensionAPI): void {
  const provider = fauxProvider({ provider: "scripted", models: [{ id: "agent" }] });
  const call = (code: string) => fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" });
  provider.setResponses([
    call('text(await tools.bash({command: "./gh-axi pr create"}))'),
    (context) => JSON.stringify(context.messages).includes("Pull `pr-format`.")
      ? call('text(await tools.read({path: "pr-format/SKILL.md"}))')
      : fauxAssistantMessage([fauxText("No format requested.")]),
    fauxAssistantMessage([fauxText("Done.")]),
  ]);
  pi.registerProvider(provider.provider);
}
