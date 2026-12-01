import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Observation = { text: string; paints: number[][] };

const isObservation = (value: unknown): value is Observation => {
  if (typeof value !== "object" || value === null) return false;
  if (!("text" in value) || !("paints" in value)) return false;
  const { text, paints } = value;
  return (
    typeof text === "string" &&
    Array.isArray(paints) &&
    paints.every((paint) => Array.isArray(paint) && paint.length === 4 && paint.every((channel) => typeof channel === "number"))
  );
};

type CdpMessage = {
  id?: number;
  method?: string;
  sessionId?: string;
  result?: { targetId?: string; sessionId?: string; result?: { value?: unknown } };
};

const isCdpMessage = (value: unknown): value is CdpMessage => {
  if (typeof value !== "object" || value === null) return false;
  if ("id" in value && typeof value.id !== "number") return false;
  if ("method" in value && typeof value.method !== "string") return false;
  if ("sessionId" in value && typeof value.sessionId !== "string") return false;
  if (!("result" in value)) return true;
  return typeof value.result === "object" && value.result !== null;
};

const executable = (path: string): boolean => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

const onPath = (name: string): string | undefined => {
  for (const dir of (process.env.PATH ?? "").split(":")) {
    const full = join(dir, name);
    if (full !== "" && executable(full)) return full;
  }
  return undefined;
};

const cachedChromium = (): string[] => {
  const home = process.env.HOME ?? "";
  if (home === "") return [];
  let entries: string[] = [];
  try {
    entries = readdirSync(join(home, ".cache", "ms-playwright"));
  } catch {
    return [];
  }
  const found: string[] = [];
  for (const entry of entries) {
    if (!entry.startsWith("chromium-")) continue;
    const full = join(home, ".cache", "ms-playwright", entry, "chrome-linux", "chrome");
    if (executable(full)) found.push(full);
  }
  return found;
};

const chromeBinary = (): string | undefined => {
  const override = process.env.CHROME_PATH ?? "";
  if (override !== "" && executable(override)) return override;
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    const found = onPath(name);
    if (found !== undefined) return found;
  }
  return cachedChromium().at(0);
};

const openSocket = (url: string): Promise<WebSocket> =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.onopen = () => resolve(socket);
    socket.onerror = () => reject(new Error("the browser socket failed to open"));
  });

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const ANSWER_WITHIN_MS = 10_000;

const START_WITHIN_MS = 20_000;

const START_ATTEMPTS = 2;

// Chrome's helper processes outlive a kill of the browser alone and keep writing into the profile after it is removed.
const killTree = (browser: ChildProcess): void => {
  if (browser.pid === undefined) return;
  try {
    process.kill(-browser.pid, "SIGKILL");
  } catch {
    return;
  }
};

const READ = `(() => {
  const shown = (el) => el.getClientRects().length > 0 && el.checkVisibility({ visibilityProperty: true });
  const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const srgb = (value) => {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = "transparent";
    pen.fillStyle = value;
    pen.fillRect(0, 0, 1, 1);
    return [...pen.getImageData(0, 0, 1, 1).data];
  };
  const ignored = new Set(["currentcolor", "inherit", "initial", "unset", "revert", "revert-layer"]);
  const explicit = (value) => {
    const v = (value || "").trim().toLowerCase();
    return v !== "" && !ignored.has(v);
  };
  const authorRules = [];
  for (const sheet of document.styleSheets) {
    let list = null;
    try { list = sheet.cssRules; } catch (e) { continue; }
    if (!list) continue;
    const stack = Array.from(list);
    while (stack.length > 0) {
      const rule = stack.pop();
      if (rule.selectorText !== undefined && rule.style !== undefined) authorRules.push(rule);
      if (rule.cssRules) {
        let include = true;
        if (rule.media !== undefined && rule.conditionText !== undefined) {
          try { include = matchMedia(rule.conditionText).matches; } catch (e) { include = true; }
        }
        if (include) {
          for (const child of rule.cssRules) stack.push(child);
        }
      }
    }
  }
  const matched = (el) => {
    const out = [];
    if (el.style !== undefined) out.push(el.style);
    for (const rule of authorRules) {
      let hits = false;
      try { hits = el.matches(rule.selectorText); } catch (e) { continue; }
      if (hits) out.push(rule.style);
    }
    return out;
  };
  const wider = { "outline-color": ["outline"], "text-decoration-color": ["text-decoration"], "text-emphasis-color": ["text-emphasis"], "background-color": ["background"] };
  const flowSide = { top: "border-block-start", bottom: "border-block-end", left: "border-inline-start", right: "border-inline-end" };
  const writtenAs = (property, rtl) => {
    const side = /^border-(top|right|bottom|left)-color$/.exec(property);
    if (side === null) return { longhands: [property], shorthands: wider[property] || [] };
    const mirrored = rtl ? { left: "right", right: "left" }[side[1]] || side[1] : side[1];
    const flow = flowSide[mirrored];
    const axis = flow.startsWith("border-block") ? "border-block" : "border-inline";
    return { longhands: [property, flow + "-color"], shorthands: ["border", "border-" + side[1], "border-color", flow, axis, axis + "-color"] };
  };
  const presentational = { color: "color", "background-color": "bgcolor", fill: "fill", stroke: "stroke" };
  const sets = (el, styles, rtl, property) => {
    const { longhands, shorthands } = writtenAs(property, rtl);
    for (const s of styles) {
      const written = longhands.map((name) => s.getPropertyValue(name)).filter((value) => value !== "");
      // A longhand reads empty only while a var() shorthand awaits substitution.
      const authored = written.length > 0 ? written.some(explicit) : shorthands.some((name) => s.getPropertyValue(name).includes("var("));
      if (authored) return true;
    }
    const attribute = presentational[property];
    return attribute !== undefined && explicit(el.getAttribute(attribute));
  };
  const page = new Set([document.documentElement, document.body]);
  const borders = ["border-top-color", "border-right-color", "border-bottom-color", "border-left-color"];
  const probe = ["color", ...borders, "outline-color", "text-decoration-color", "text-emphasis-color", "fill", "stroke"];
  const paints = new Map();
  const add = (value) => {
    if (!paints.has(value)) paints.set(value, srgb(value));
  };
  for (const el of document.querySelectorAll("*")) {
    if (!shown(el)) continue;
    const styles = matched(el);
    const computed = getComputedStyle(el);
    const rtl = computed.direction === "rtl";
    const read = page.has(el) ? probe : [...probe, "background-color"];
    for (const property of read) {
      if (sets(el, styles, rtl, property)) add(computed.getPropertyValue(property));
    }
  }
  return { text: document.body ? document.body.innerText : "", paints: [...paints.values()] };
})()`;
const serveFixture = async (html: string): Promise<{ server: Server; fixture: string }> => {
  const server = createServer((request, response) => {
    const name = (request.url ?? "/").split("?")[0];
    if (name !== "/" && name !== "/index.html") {
      response.writeHead(404);
      response.end("no such fixture file");
      return;
    }
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  if (port === 0) {
    server.close();
    throw new Error("the fixture server did not bind");
  }
  return { server, fixture: `127.0.0.1:${port}` };
};

const launchBrowser = (binary: string, profile: string, fixture: string): ChildProcess =>
  spawn(
    binary,
    [
      "--headless",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--no-first-run",
      "--disable-extensions",
      "--disable-crash-reporter",
      "--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1",
      "--proxy-server=http://127.0.0.1:9",
      `--proxy-bypass-list=<-loopback>;${fixture}`,
      `--user-data-dir=${profile}`,
      "--remote-debugging-port=0",
      "about:blank",
    ],
    { env: { ...process.env, TMPDIR: profile }, detached: true },
  );

const debuggingEndpoint = (running: ChildProcess): Promise<string> => {
  const stderr = running.stderr;
  if (stderr === null) return Promise.reject(new Error("the browser hid its standard error"));
  let output = "";
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the browser printed no debugging endpoint")), START_WITHIN_MS);
    const fail = (error: Error) => {
      clearTimeout(timer);
      reject(error);
    };
    stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      const found = output.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (found?.[1] !== undefined) {
        clearTimeout(timer);
        resolve(found[1]);
      }
    });
    running.on("error", fail);
    running.on("exit", () => fail(new Error(`the browser exited before accepting a connection: ${output.trim().split("\n").at(0) ?? ""}`)));
  });
};

type Cdp = {
  send: (method: string, params?: Record<string, unknown>, sessionId?: string) => Promise<CdpMessage>;
  listen: (listener: (message: CdpMessage) => void) => void;
  busy: () => boolean;
};

const connect = (socket: WebSocket): Cdp => {
  let next = 0;
  let inflight = 0;
  const waiting = new Map<number, (message: CdpMessage) => void>();
  const listeners: Array<(message: CdpMessage) => void> = [];
  socket.onmessage = (event: MessageEvent) => {
    const parsed: unknown = JSON.parse(String(event.data));
    if (!isCdpMessage(parsed)) return;
    const message = parsed;
    const answer = message.id === undefined ? undefined : waiting.get(message.id);
    if (answer !== undefined) {
      waiting.delete(message.id ?? 0);
      answer(message);
      return;
    }
    if (message.method === "Network.requestWillBeSent") inflight += 1;
    if (message.method === "Network.loadingFinished" || message.method === "Network.loadingFailed") inflight = Math.max(0, inflight - 1);
    for (const listener of listeners) listener(message);
  };
  const send: Cdp["send"] = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      next += 1;
      const id = next;
      socket.send(JSON.stringify(sessionId === undefined ? { id, method, params } : { id, method, params, sessionId }));
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error(`the browser did not answer ${method} within ${ANSWER_WITHIN_MS / 1000} seconds`));
      }, ANSWER_WITHIN_MS);
      waiting.set(id, (message) => {
        clearTimeout(timer);
        resolve(message);
      });
    });
  return { send, listen: (listener) => listeners.push(listener), busy: () => inflight > 0 };
};

const openPage = async (cdp: Cdp): Promise<string> => {
  const created = await cdp.send("Target.createTarget", { url: "about:blank" });
  const targetId = created.result?.targetId ?? "";
  if (targetId === "") throw new Error("the browser opened no page target");
  const attached = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const session = attached.result?.sessionId ?? "";
  if (session === "") throw new Error("the browser attached to no page session");
  await cdp.send("Page.enable", {}, session);
  await cdp.send("Runtime.enable", {}, session);
  await cdp.send("Network.enable", {}, session);
  return session;
};

const loadPage = async (cdp: Cdp, session: string, fixture: string): Promise<void> => {
  const loaded = new Promise<void>((resolve) => {
    const timer = setTimeout(() => resolve(), 10_000);
    cdp.listen((message) => {
      if (message.sessionId === session && message.method === "Page.loadEventFired") {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  await cdp.send("Page.navigate", { url: `http://${fixture}/index.html` }, session);
  await loaded;
};

const readPage = async (cdp: Cdp, session: string): Promise<Observation> => {
  const answered = await cdp.send("Runtime.evaluate", { expression: READ, returnByValue: true }, session);
  const value = answered.result?.result?.value;
  if (!isObservation(value)) throw new Error("the browser returned no readable page");
  return value;
};

const settle = async (read: () => Promise<Observation>, wanted: readonly RegExp[], busy: () => boolean): Promise<Observation> => {
  let latest = await read();
  const factsBy = Date.now() + 2_500;
  while (Date.now() < factsBy && !wanted.every((fact) => fact.test(latest.text))) {
    await sleep(150);
    latest = await read();
  }
  let changedAt = Date.now();
  const settling = Date.now();
  while (Date.now() - settling < 8_000) {
    const value = await read();
    if (value.text !== latest.text) changedAt = Date.now();
    latest = value;
    if (!busy() && Date.now() - changedAt > 400) break;
    await sleep(150);
  }
  return latest;
};

const startBrowser = async (binary: string, profile: string, fixture: string, started: (browser: ChildProcess) => void): Promise<{ browser: ChildProcess; endpoint: string }> => {
  for (let attempt = 1; ; attempt += 1) {
    const browser = launchBrowser(binary, join(profile, String(attempt)), fixture);
    started(browser);
    try {
      return { browser, endpoint: await debuggingEndpoint(browser) };
    } catch (error) {
      killTree(browser);
      if (attempt >= START_ATTEMPTS) throw error;
    }
  }
};

const observeIn = async (running: ChildProcess, endpoint: string, fixture: string, wanted: readonly RegExp[]): Promise<Observation> => {
  const left = new Promise<void>((resolve) => running.on("exit", () => resolve()));
  const socket = await openSocket(endpoint);
  try {
    const cdp = connect(socket);
    const session = await openPage(cdp);
    await loadPage(cdp, session, fixture);
    const latest = await settle(() => readPage(cdp, session), wanted, cdp.busy);
    await cdp.send("Browser.close", {}).catch(() => undefined);
    socket.close();
    await Promise.race([left, sleep(5_000)]);
    return latest;
  } finally {
    if (socket.readyState === WebSocket.OPEN) socket.close();
  }
};

const observe = async (html: string, wanted: readonly RegExp[], binary: string, profile: string, started: (browser: ChildProcess) => void): Promise<Observation> => {
  const { server, fixture } = await serveFixture(html);
  let browser: ChildProcess | undefined;
  try {
    const running = await startBrowser(binary, profile, fixture, (spawned) => {
      browser = spawned;
      started(spawned);
    });
    return await observeIn(running.browser, running.endpoint, fixture, wanted);
  } finally {
    if (browser !== undefined) killTree(browser);
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
};

const wantedFrom = (argument: string): RegExp[] => {
  const asked: unknown = JSON.parse(argument);
  if (!Array.isArray(asked)) return [];
  return asked.flatMap((entry: unknown) => {
    if (!Array.isArray(entry) || typeof entry[0] !== "string" || typeof entry[1] !== "string") return [];
    try {
      return [new RegExp(entry[0], entry[1])];
    } catch {
      return [];
    }
  });
};

const main = async (): Promise<Observation> => {
  const html = process.argv[2] ?? "";
  if (html === "") throw new Error("the probe received no page");
  const wanted = wantedFrom(process.argv[3] ?? "[]");
  const binary = chromeBinary();
  if (binary === undefined) throw new Error("no headless browser is installed");
  const profile = mkdtempSync(join(tmpdir(), "glanced-profile-"));
  let browser: ChildProcess | undefined;
  const removeAll = () => {
    if (browser !== undefined) killTree(browser);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  process.once("SIGTERM", () => {
    removeAll();
    console.log(JSON.stringify({ error: "the probe was stopped before the page settled" }));
    process.exit(0);
  });
  try {
    return await observe(html, wanted, binary, profile, (spawned) => {
      browser = spawned;
    });
  } finally {
    removeAll();
  }
};

try {
  console.log(JSON.stringify(await main()));
} catch (error) {
  console.log(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
}
process.exit(0);
