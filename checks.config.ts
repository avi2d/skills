import { defineConfig } from "@avi2dg/checks/config";

// The Dispatcher in every harness still refuses an agent's run of the whole suite.
export default defineConfig({ agentTests: { allowLocal: true } });
