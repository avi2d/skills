import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const entrypoint = new URL("../../../src/monitor/skills.ts", import.meta.url).pathname;

export const bundleSkillsCli = async (): Promise<{ file: string; close: () => Promise<void> }> => {
  const dir = await mkdtemp(join(tmpdir(), "skills-cli-"));
  const close = () => rm(dir, { recursive: true, force: true });
  try {
    const result = await Bun.build({
      entrypoints: [entrypoint],
      target: "bun",
      outdir: dir,
      naming: "skills.js",
    });
    if (!result.success) throw new Error("Could not bundle the Skills CLI.");
    return { file: join(dir, "skills.js"), close };
  } catch (error) {
    await close();
    throw error;
  }
};
