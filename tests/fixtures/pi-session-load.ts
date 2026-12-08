import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";

const [root, before, after] = process.argv.slice(2);
if (!root || !before || !after || !process.env.SKILLS_LAUNCH_DIR) throw new Error("Expected isolated Pi fixture paths.");
const active = join(root, "active");
const agentDir = join(root, "agent");
await mkdir(agentDir, { recursive: true });
await cp(before, active, { recursive: true });
process.env.JITI_FS_CACHE = "false";
const loader = new DefaultResourceLoader({
  cwd: root, agentDir, additionalExtensionPaths: [join(active, "index.ts")],
  noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
});
await loader.reload();
const modelRuntime = await ModelRuntime.create({
  authPath: join(agentDir, "auth.json"), modelsPath: null, refreshOnCreate: false,
});
const { session } = await createAgentSession({
  cwd: root, agentDir, resourceLoader: loader, modelRuntime,
  settingsManager: SettingsManager.inMemory(), sessionManager: SessionManager.inMemory(root), noTools: "all",
});
const errors: string[] = [];
const save = async (name: string) => {
  const launch = process.env.SKILLS_LAUNCH_DIR;
  if (!launch) throw new Error("The launch directory disappeared.");
  await writeFile(join(root, name), JSON.stringify({
    initial: JSON.parse(await readFile(join(launch, "initial.json"), "utf8")),
    latest: JSON.parse(await readFile(join(launch, "latest.json"), "utf8")),
  }));
};
try {
  await session.bindExtensions({ onError: (error) => errors.push(error.error) });
  await save("startup.json");
  await cp(after, active, { recursive: true });
  await session.reload();
  await save("reload.json");
  if (errors.length > 0) throw new Error(errors.join("\n"));
} finally {
  session.dispose();
}
