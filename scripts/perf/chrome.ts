// A small Chrome DevTools Protocol client for the benchmark: starts a private
// headless Chrome with a throwaway profile and opens pages in it.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type ExceptionDetails = { text: string; exception?: { description?: string } };
type ProtocolEvent = { sessionId?: string } & (
  | { method: "Network.requestWillBeSent"; params: unknown }
  | { method: "Network.loadingFinished"; params: { encodedDataLength: number } }
  | { method: "Runtime.exceptionThrown"; params: { exceptionDetails: ExceptionDetails } }
);
type Responses = {
  "Target.createTarget": { targetId: string };
  "Target.attachToTarget": { sessionId: string };
  "Target.createBrowserContext": { browserContextId: string };
  "Runtime.evaluate": { result: { value: unknown }; exceptionDetails?: ExceptionDetails };
  "Performance.getMetrics": { metrics: { name: string; value: number }[] };
  "SystemInfo.getProcessInfo": { processInfo: { cpuTime: number }[] };
  "Page.captureScreenshot": { data: string };
  "Page.getLayoutMetrics": { cssContentSize: { height: number } };
};
type ResponseFor<M extends string> = M extends keyof Responses ? Responses[M] : unknown;

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const FLAGS = [
  "--headless=new", "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
  "--disable-background-networking", "--disable-component-update", "--disable-sync", "--mute-audio", "--use-mock-keychain",
  "--force-color-profile=srgb", "--window-size=1440,900",
  // Only the local stub server can be reached.
  "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
];

// Collected before any page script runs. `ready` is when the scenario's main
// content (`selector`) first appears in the document.
const observe = (selector: string) => `(() => {
  const seen = window.__perf = { lcp: 0, cls: 0, blocking: 0, ready: 0 };
  const on = (type, handle) => new PerformanceObserver((list) => list.getEntries().forEach(handle)).observe({ type, buffered: true });
  on("largest-contentful-paint", (entry) => { seen.lcp = entry.startTime; });
  on("layout-shift", (entry) => { if (!entry.hadRecentInput) seen.cls += entry.value; });
  on("longtask", (entry) => { seen.blocking += Math.max(0, entry.duration - 50); });
  const watcher = new MutationObserver(() => {
    if (document.querySelector(${JSON.stringify(selector)})) { seen.ready = performance.now(); watcher.disconnect(); }
  });
  watcher.observe(document, { childList: true, subtree: true });
})()`;

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export async function launchChrome() {
  const profile = mkdtempSync(join(tmpdir(), "hl-perf-"));
  const process_ = spawn(CHROME, [...FLAGS, `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const address = await new Promise<string>((done, fail) => {
    let output = "";
    const timer = setTimeout(() => fail(new Error("Chrome did not start")), 20_000);
    process_.stderr.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/ws:\/\/\S+/);
      if (match) {
        clearTimeout(timer);
        done(match[0]);
      }
    });
  });
  const socket = new WebSocket(address);
  await new Promise((done) => { socket.onopen = done; });

  let lastId = 0;
  const pending = new Map<number, { done: (value: unknown) => void; fail: (error: Error) => void; method: string }>();
  const listeners = new Set<(event: ProtocolEvent) => void>();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) {
      listeners.forEach((listener) => listener(message));
      return;
    }
    const request = pending.get(message.id);
    if (!request) return;
    const { done, fail, method } = request;
    pending.delete(message.id);
    if (message.error) {
      fail(new Error(`${method}: ${message.error.message}`));
    } else {
      done(message.result);
    }
  };
  const send = <M extends string>(method: M, params: object = {}, sessionId?: string) =>
    new Promise<ResponseFor<M>>((done, fail) => {
      lastId += 1;
      pending.set(lastId, { done: (value) => done(value as ResponseFor<M>), fail, method });
      socket.send(JSON.stringify({ id: lastId, method, params, sessionId }));
    });

  async function openPage(context: string, { selector = "main", slow = false, mobile = false } = {}) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId: context });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const call = <M extends string>(method: M, params?: object) => send(method, params, sessionId);
    const network = { bytes: 0, requests: 0, errors: [] as string[] };
    const listener = ({ sessionId: from, method, params }: ProtocolEvent) => {
      if (from !== sessionId) {
        return;
      }
      if (method === "Network.requestWillBeSent") {
        network.requests += 1;
      } else if (method === "Network.loadingFinished") {
        network.bytes += params.encodedDataLength;
      } else if (method === "Runtime.exceptionThrown") {
        network.errors.push(params.exceptionDetails.exception?.description?.split("\n")[0] ?? params.exceptionDetails.text);
      }
    };
    listeners.add(listener);
    await Promise.all(["Page.enable", "Network.enable", "Performance.enable", "Runtime.enable"].map((method) => call(method)));
    await call("Page.addScriptToEvaluateOnNewDocument", { source: observe(selector) });
    const screen = mobile
      ? { width: 393, height: 852, deviceScaleFactor: 3, mobile: true }
      : { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false };
    const resize = (height: number) => call("Emulation.setDeviceMetricsOverride", { ...screen, height });
    await resize(screen.height);
    if (slow) {
      await call("Emulation.setCPUThrottlingRate", { rate: 4 });
      await call("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
    }

    const evaluate = async <T = unknown>(expression: string) => {
      const { result, exceptionDetails } = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (exceptionDetails) {
        throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      }
      return result.value as T;
    };
    return {
      call,
      evaluate,
      resize,
      network,
      targetId,
      goto: (url: string) => call("Page.navigate", { url }),
      async waitFor(expression: string, timeout = 20_000) {
        for (const start = Date.now(); !(await evaluate(`Boolean(${expression})`)); await sleep(25)) {
          if (Date.now() - start > timeout) {
            throw new Error(`timed out waiting for ${expression}`);
          }
        }
      },
      metrics: async () => Object.fromEntries((await call("Performance.getMetrics")).metrics.map(({ name, value }) => [name, value])),
      async close() {
        listeners.delete(listener);
        await send("Target.closeTarget", { targetId });
      },
    };
  }

  return {
    send,
    openPage,
    pid: process_.pid,
    // Every page visit gets its own browser context, so it starts with an empty cache.
    async inContext<T>(run: (context: string) => Promise<T>) {
      const { browserContextId } = await send("Target.createBrowserContext");
      try {
        return await run(browserContextId);
      } finally {
        await send("Target.disposeBrowserContext", { browserContextId });
      }
    },
    // CPU time used so far by the browser, GPU and page processes together.
    cpuMs: async () => (await send("SystemInfo.getProcessInfo")).processInfo.reduce((sum, item) => sum + item.cpuTime, 0) * 1000,
    async close() {
      const exited = new Promise((done) => process_.once("exit", done));
      await Promise.race([send("Browser.close").catch(() => {}), sleep(2_000)]);
      await Promise.race([exited, sleep(3_000)]);
      if (process_.exitCode === null) {
        process_.kill();
      }
      // A helper that outlives Chrome can keep this pipe open, and Bun with it.
      process_.stderr.destroy();
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
