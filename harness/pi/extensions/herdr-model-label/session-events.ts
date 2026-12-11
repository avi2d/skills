import type { Handler, Pi } from "./types";

export function onSessionEvents(pi: Pi, observe: Handler): void {
  pi.on("model_select", observe);
  pi.on("thinking_level_select", observe);
  pi.on("turn_end", observe);
  pi.on("session_compact", observe);
  pi.on("session_tree", observe);
}
