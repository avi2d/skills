import type { Index } from "./dispatch";
import type { Harness } from "./harness";
import type { Hook, Payload } from "./hook-harness";
import { recordLoad } from "./load-receipt";
import { readIndex } from "./read-index";

export function loadedHook(path: string, harness: Exclude<Harness, "pi">, hook: Hook, payload: Payload, buildId: string): Index {
  const { index, indexDigest } = readIndex(path, harness);
  if (payload.hook_event_name === hook && payload.session_id) {
    const initial = hook === "SessionStart" && (payload.source === "startup" || payload.source === "resume");
    recordLoad(payload.session_id, { harness, event: hook, buildId, indexDigest, initial });
  }
  return index;
}
