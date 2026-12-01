import { spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Observation = { text: string; stateFound: boolean; paints: string[]; marks: string[] };

const isObservation = (value: unknown): value is Observation => {
  if (typeof value !== "object" || value === null) return false;
  if (!("text" in value) || !("stateFound" in value) || !("paints" in value) || !("marks" in value)) return false;
  const { text, stateFound, paints, marks } = value;
  return (
    typeof text === "string" &&
    typeof stateFound === "boolean" &&
    Array.isArray(paints) &&
    paints.every((paint) => typeof paint === "string") &&
    Array.isArray(marks) &&
    marks.every((mark) => typeof mark === "string")
  );
};

type CdpMessage = {
  id?: number;
  method?: string;
  sessionId?: string;
  result?: { targetId?: string; sessionId?: string; result?: { value?: unknown } };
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

const failed = (message: string): never => {
  console.log(JSON.stringify({ error: message }));
  process.exit(0);
};

const main = async (): Promise<void> => {
  const html = process.argv[2] ?? "";
  if (html === "") failed("the probe received no page");
  const wanted: RegExp[] = [];
  const asked: unknown = JSON.parse(process.argv[3] ?? "[]");
  if (Array.isArray(asked)) {
    for (const entry of asked) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string" || typeof entry[1] !== "string") continue;
      try {
        wanted.push(new RegExp(entry[0], entry[1]));
      } catch {
        continue;
      }
    }
  }
  const binary = chromeBinary();
  if (binary === undefined) failed("no headless browser is installed");
  const root = mkdtempSync(join(tmpdir(), "glanced-page-"));
  const profile = mkdtempSync(join(tmpdir(), "glanced-profile-"));
  writeFileSync(join(root, "index.html"), html);
  const server = createServer((request, response) => {
    const name = (request.url ?? "/").split("?")[0] ?? "/";
    const file = join(root, name === "/" ? "index.html" : name);
    try {
      const body = readFileSync(file);
      response.writeHead(200, { "Content-Type": file.endsWith(".json") ? "application/json" : "text/html" });
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end("no such fixture file");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const port = typeof address === "object" && address !== null && "port" in address && typeof address.port === "number" ? address.port : 0;
  if (port === 0) failed("the fixture server did not bind");
  const browser = spawn(binary, [
    "--headless",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--disable-extensions",
    "--disable-crash-reporter",
    "--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1",
    `--user-data-dir=${profile}`,
    "--remote-debugging-port=0",
    "about:blank",
  ]);
  const left = new Promise<void>((resolve) => browser.on("exit", () => resolve()));
  try {
    const stderr = browser.stderr;
    if (stderr === null) failed("the browser hid its standard error");
    let output = "";
    const endpoint = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("the browser printed no debugging endpoint")), 15_000);
      stderr.on("data", (chunk: Buffer) => {
        output += chunk.toString();
        const found = output.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (found?.[1] !== undefined) {
          clearTimeout(timer);
          resolve(found[1]);
        }
      });
      browser.on("error", reject);
      browser.on("exit", () => reject(new Error("the browser exited before accepting a connection")));
    });
    const socket = await openSocket(endpoint);
    try {
      let next = 0;
      const waiting = new Map<number, (message: CdpMessage) => void>();
      let inflight = 0;
      socket.onmessage = (event: MessageEvent) => {
        const message: CdpMessage = JSON.parse(String(event.data));
        const answer = message.id === undefined ? undefined : waiting.get(message.id);
        if (answer !== undefined) {
          waiting.delete(message.id ?? 0);
          answer(message);
          return;
        }
        if (message.method === "Network.requestWillBeSent") inflight += 1;
        if (message.method === "Network.loadingFinished" || message.method === "Network.loadingFailed") inflight = Math.max(0, inflight - 1);
      };
      const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<CdpMessage> =>
        new Promise((resolve) => {
          next += 1;
          waiting.set(next, resolve);
          const body = sessionId === undefined ? { id: next, method, params } : { id: next, method, params, sessionId };
          socket.send(JSON.stringify(body));
        });
      const created = await send("Target.createTarget", { url: "about:blank" });
      const targetId = created.result?.targetId ?? "";
      if (targetId === "") failed("the browser opened no page target");
      const attached = await send("Target.attachToTarget", { targetId, flatten: true });
      const session = attached.result?.sessionId ?? "";
      if (session === "") failed("the browser attached to no page session");
      await send("Page.enable", {}, session);
      await send("Runtime.enable", {}, session);
      await send("Network.enable", {}, session);
      const loaded = new Promise<void>((resolve) => {
        const previous = socket.onmessage;
        const timer = setTimeout(() => resolve(), 10_000);
        socket.onmessage = (event: MessageEvent) => {
          if (previous !== null) previous.call(socket, event);
          const message: CdpMessage = JSON.parse(String(event.data));
          if (message.sessionId === session && message.method === "Page.loadEventFired") {
            clearTimeout(timer);
            resolve();
          }
        };
      });
      await send("Page.navigate", { url: `http://127.0.0.1:${port}/index.html` }, session);
      await loaded;
      const read = `(() => {
        const shown = (el) => {
          if (el.getClientRects().length === 0) return false;
          const style = getComputedStyle(el);
          return style.display !== "none" && style.visibility !== "hidden";
        };
        const state = ["h1", "h2", "h3", "[role=status]"].flatMap((selector) => [...document.querySelectorAll(selector)]).find(shown);
        const probe = ["color", "background-color", "border-top-color", "outline-color", "text-decoration-color", "text-emphasis-color", "fill", "stroke"];
        const paints = [];
        if (state !== undefined) {
          for (const el of [state, ...state.querySelectorAll("*")]) {
            if (!shown(el)) continue;
            const style = getComputedStyle(el);
            for (const property of probe) paints.push(style.getPropertyValue(property));
          }
        }
        const marks = [];
        for (const el of document.querySelectorAll("svg path, svg circle, svg rect, svg ellipse, svg polygon, svg line, svg text")) {
          if (!shown(el)) continue;
          const style = getComputedStyle(el);
          marks.push(style.getPropertyValue("fill"), style.getPropertyValue("stroke"));
        }
        return { text: document.body ? document.body.innerText : "", stateFound: state !== undefined, paints, marks };
      })()`;
      const readText = async (): Promise<Observation> => {
        const answered = await send("Runtime.evaluate", { expression: read, returnByValue: true }, session);
        const value = answered.result?.result?.value;
        if (!isObservation(value)) failed("the browser returned no readable text");
        return value;
      };
      let latest: Observation | null = null;
      const factsBy = Date.now() + 2_500;
      while (Date.now() < factsBy) {
        const value = await readText();
        latest = value;
        if (wanted.every((fact) => fact.test(value.text))) break;
        await sleep(150);
      }
      let text: string | null = latest?.text ?? null;
      let changedAt = Date.now();
      const started = Date.now();
      while (Date.now() - started < 8_000) {
        const value = await readText();
        if (value.text !== text) {
          text = value.text;
          changedAt = Date.now();
        }
        latest = value;
        if (inflight === 0 && Date.now() - changedAt > 400) break;
        await sleep(150);
      }
      console.log(JSON.stringify({ text: latest?.text ?? "", stateFound: latest?.stateFound ?? false, paints: latest?.paints ?? [], marks: latest?.marks ?? [] }));
      await send("Browser.close", {}).catch(() => undefined);
      socket.close();
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => resolve(), 5_000);
        left.then(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    } finally {
      if (socket.readyState === WebSocket.OPEN) socket.close();
    }
  } finally {
    browser.kill("SIGKILL");
    if ("closeAllConnections" in server && typeof server.closeAllConnections === "function") server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        rmSync(profile, { recursive: true, force: true });
        break;
      } catch {
        await sleep(200);
      }
    }
  }
};

await main();

