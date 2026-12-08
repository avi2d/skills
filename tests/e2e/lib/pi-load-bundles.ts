import { appendFile, copyFile, mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { bundle, embeddedBuildOf, PI_BUNDLE } from "../../../src/generate/bundle";
import { valueOf } from "../../lib/effect";

interface PiBuild {
  readonly dir: string;
  readonly buildId: string;
  readonly index: string;
}

const repo = new URL("../../../", import.meta.url).pathname;

export const piLoadBundles = async (root: string): Promise<{ before: PiBuild; after: PiBuild }> => {
  const source = join(root, "source");
  for (const file of Object.keys(PI_BUNDLE.files).filter((name) => !name.startsWith("@"))) {
    await mkdir(dirname(join(source, file)), { recursive: true });
    await copyFile(join(repo, file), join(source, file));
  }
  const build = async (name: string): Promise<PiBuild> => {
    const dir = join(root, name);
    await mkdir(dir);
    let buildId: string | undefined;
    for (const [path, bytes] of await valueOf(bundle(PI_BUNDLE, source + "/"))) {
      await writeFile(join(dir, basename(path)), bytes);
      if (basename(path) === "index.ts") buildId = embeddedBuildOf(bytes);
    }
    if (!buildId) throw new Error("The generated Pi entry has no build identity.");
    const index = JSON.stringify({ harness: "pi", rules: [], profiles: [], hub: [] }) + (name === "after" ? "\n" : "");
    await writeFile(join(dir, "dispatch.json"), index);
    return { dir, buildId, index };
  };
  const before = await build("before");
  await appendFile(join(source, "src/dispatcher/pi-dispatcher.ts"), '\nvoid "updated-fixture";\n');
  return { before, after: await build("after") };
};
