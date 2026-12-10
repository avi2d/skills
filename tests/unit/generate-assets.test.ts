import { expect, test } from "bun:test";
import { HARNESSES } from "../../src/bodies/bodies";
import { bodies } from "../lib/tree";

test("generate-assets reaches every harness, rather than only the Codex sessions it runs", () => {
  const skill =
    bodies.find((body) => body.name === "generate-assets" && body.kind === "skill") ?? expect.unreachable("generate-assets skill is absent");
  expect(skill.harnesses ?? HARNESSES).toEqual([...HARNESSES]);
});
