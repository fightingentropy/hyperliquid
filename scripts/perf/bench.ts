#!/usr/bin/env bun
// Dashboard benchmark. Builds the current source, serves it on localhost with
// synthetic API data and measures it in headless Chrome. See PERF.md.
//
//   bun run perf                              build and measure every scenario
//   bun run perf --only load,idle-unstaking   just these scenarios
//   bun run perf --vs DIR                  compare the build in DIR (before) with this source (after)
//   bun run perf --build DIR               measure DIR instead of building; with --vs, use it as "after"
//   bun run perf shots --vs DIR            pixel-compare screenshots of both builds
//   bun run perf serve [--build DIR] [--port 41500]   only serve, for a look in a browser
//   bun run perf open --only idle-unstaking   open one page, print Chrome's process id, wait for Ctrl-C
//   Other flags: -n RUNS (default 10), --json FILE, --out DIR (screenshots)
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { launchChrome, sleep } from "./chrome.ts";
import { serve } from "./server.ts";

type Chrome = Awaited<ReturnType<typeof launchChrome>>;
type Page = Awaited<ReturnType<Chrome["openPage"]>>;
type Metrics = Record<string, number>;
type Scenario = {
  path: string;
  ready: string;
  run: (chrome: Chrome, base: string, scenario: Scenario) => Promise<Metrics>;
  slow?: boolean;
  warm?: boolean;
  hidden?: boolean;
  window?: number;
  labels?: string[];
};

const PROJECT = fileURLToPath(new URL("../..", import.meta.url));
const WALLET = "/wallets/0x8def9f50456c6c4e37fa5d3d57f108ed23992dae";
// A line, area or bar that has data. The chart's own <svg> is no proof of that:
// it is also there while the chart is empty, and legends contain one too.
const DRAWN = ".recharts-line-curve, .recharts-area-curve, .recharts-bar-rectangle path";
// The plot itself, for pointing at.
const PLOT = ".recharts-wrapper > .recharts-surface";

// `ready` is the element that means the page shows its main content.
// `window` is how long a page is observed in ms (4 s for a load by default), so
// both builds are charged for the same number of live ticks. The market-flow
// window spans two of its 7 s polls.
const SCENARIOS: Record<string, Scenario> = {
  load: { path: "/market-flow", ready: DRAWN, run: load },
  "load-slow": { path: "/market-flow", ready: DRAWN, run: load, slow: true, window: 14_000 },
  "load-warm": { path: "/market-flow", ready: DRAWN, run: load, warm: true },
  "load-warm-slow": { path: "/market-flow", ready: DRAWN, run: load, slow: true, warm: true, window: 14_000 },
  "load-unstaking": { path: "/unstaking", ready: DRAWN, run: load },
  "load-wallet": { path: WALLET, ready: DRAWN, run: load },
  "load-tracked": { path: "/tracked", ready: DRAWN, run: load },
  "load-strength": { path: "/relative-strength", ready: DRAWN, run: load },
  "load-liquidations": { path: "/liquidations", ready: DRAWN, run: load },
  "idle-market-flow": { path: "/market-flow", ready: DRAWN, run: idle, window: 14_000 },
  "idle-market-flow-hidden": { path: "/market-flow", ready: DRAWN, run: idle, hidden: true, window: 14_000 },
  "idle-unstaking": { path: "/unstaking", ready: DRAWN, run: idle, window: 8_000 },
  "idle-unstaking-hidden": { path: "/unstaking", ready: DRAWN, run: idle, hidden: true, window: 8_000 },
  "clicks-market-flow": { path: "/market-flow", ready: DRAWN, run: clicks, labels: ["Total volume", "Net flow", "Top 100", "30D", "Cumulative", "Interval", "BTC", "Top 25"] },
  "clicks-wallet": { path: WALLET, ready: DRAWN, run: clicks, labels: ["Trades", "Statistics", "Holdings", "Performance", "Orders", "Positions"] },
  "refresh-liquidations": { path: "/liquidations", ready: DRAWN, run: clicks, labels: Array<string>(4).fill("Refresh liquidation map") },
  "hover-strength": { path: "/relative-strength", ready: DRAWN, run: hover },
};
// Pages to photograph. "path > Label" presses that button first.
const SHOTS = ["/market-flow", "/market-flow?chart=30d&chartMode=cumulative&view=total", "/unstaking", WALLET, `${WALLET} > Trades`, "/tracked",
  "/relative-strength", "/liquidations", "/watch", "/token-analytics", "/team-wallets", "/entities"];

async function load(chrome: Chrome, base: string, scenario: Scenario) {
  return chrome.inContext(async (context) => {
    if (scenario.warm) {
      const first = await chrome.openPage(context, { selector: scenario.ready });
      await first.goto(base + scenario.path);
      await first.waitFor("window.__perf?.ready");
      await sleep(1_000);
      await first.close();
    }
    const page = await chrome.openPage(context, { selector: scenario.ready, slow: scenario.slow });
    const cpu = await chrome.cpuMs();
    await page.goto(base + scenario.path);
    await sleep(scenario.window ?? 4_000);
    const [metrics, cpuAfter] = [await page.metrics(), await chrome.cpuMs()];
    const seen = await page.evaluate<{ fcp: number; lcp: number; ready: number; cls: number; blocking: number }>(`({ ...window.__perf, fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0 })`);
    checkPage(page, seen.ready, scenario);
    await page.close();
    return {
      "first paint ms": seen.fcp, "LCP ms": seen.lcp, "content ready ms": seen.ready, "layout shift": seen.cls, "blocking time ms": seen.blocking,
      "main thread ms": metrics.TaskDuration * 1000, "script ms": metrics.ScriptDuration * 1000, "CPU ms (all processes)": cpuAfter - cpu,
      "JS heap MB": metrics.JSHeapUsedSize / 1048576, "DOM nodes": metrics.Nodes, requests: page.network.requests, "transfer KB": page.network.bytes / 1024,
    };
  });
}

async function idle(chrome: Chrome, base: string, scenario: Scenario) {
  return withReadyPage(chrome, base, scenario, async (page, context) => {
    if (scenario.hidden) {
      await hide(chrome, page, context);
    }
    await sleep(1_500);
    const [before, cpu, requests, start] = [await page.metrics(), await chrome.cpuMs(), page.network.requests, Date.now()];
    await sleep(scenario.window ?? 0);
    const [after, cpuAfter, seconds] = [await page.metrics(), await chrome.cpuMs(), (Date.now() - start) / 1000];
    const rate = (name: string) => (after[name] - before[name]) / seconds;
    return {
      "CPU % (all processes)": (cpuAfter - cpu) / seconds / 10, "main thread ms/s": rate("TaskDuration") * 1000, "script ms/s": rate("ScriptDuration") * 1000,
      "style+layout ms/s": (rate("RecalcStyleDuration") + rate("LayoutDuration")) * 1000, "requests/min": ((page.network.requests - requests) * 60) / seconds,
      "JS heap MB": after.JSHeapUsedSize / 1048576,
    };
  });
}

// Puts another tab in front, as a user would, so Chrome itself hides the page.
async function hide(chrome: Chrome, page: Page, context: string) {
  const front = await chrome.openPage(context);
  await chrome.send("Target.activateTarget", { targetId: front.targetId });
  if (await page.evaluate("document.visibilityState") !== "hidden") {
    throw new Error("the page did not become hidden");
  }
}

const findButton = (label: string) => `[...document.querySelectorAll("main button")].find((item) => (item.ariaLabel || item.textContent.trim()).toLowerCase() === ${JSON.stringify(label.toLowerCase())})`;

async function clicks(chrome: Chrome, base: string, scenario: Scenario) {
  return withReadyPage(chrome, base, scenario, async (page) => {
    await page.evaluate(`addEventListener("click", (event) => {
      window.__clickPaint = new Promise((done) => requestAnimationFrame(() => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => done(performance.now() - event.timeStamp);
        channel.port2.postMessage(0);
      }));
    }, { capture: true })`);
    if (!scenario.labels?.length) throw new Error("Click scenario requires at least one button");
    const delays: number[] = [];
    const start = (await page.metrics()).TaskDuration;
    for (const label of scenario.labels) {
      const at = await page.evaluate<{ x: number; y: number }>(`(() => {
        const button = ${findButton(label)};
        button.scrollIntoView({ block: "center" });
        const box = button.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      })()`);
      await sleep(250);
      for (const type of ["mousePressed", "mouseReleased"]) {
        await page.call("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
      }
      delays.push(await page.evaluate<number>("window.__clickPaint"));
      await sleep(600);
    }
    const work = (await page.metrics()).TaskDuration - start;
    return { "typical click to paint ms": quantile(delays, 0.5), "slowest click to paint ms": Math.max(...delays), "main thread ms per click": (work * 1000) / delays.length };
  });
}

async function hover(chrome: Chrome, base: string, scenario: Scenario) {
  return withReadyPage(chrome, base, scenario, async (page) => {
    const box = await page.evaluate<{ x: number; y: number; width: number; height: number }>(`(() => { const item = document.querySelector(${JSON.stringify(PLOT)}); item.scrollIntoView({ block: "center" }); const { x, y, width, height } = item.getBoundingClientRect(); return { x, y, width, height }; })()`);
    await sleep(500);
    const before = await page.metrics();
    const moves = 60;
    for (let move = 0; move < moves; move += 1) {
      await page.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x + box.width * (0.15 + (0.7 * move) / moves), y: box.y + box.height * 0.5 });
    }
    await sleep(300);
    const after = await page.metrics();
    return { "main thread ms per move": ((after.TaskDuration - before.TaskDuration) * 1000) / moves, "script ms per move": ((after.ScriptDuration - before.ScriptDuration) * 1000) / moves };
  });
}

async function withReadyPage<T>(chrome: Chrome, base: string, scenario: Scenario, run: (page: Page, context: string) => Promise<T>) {
  return chrome.inContext(async (context) => {
    const page = await chrome.openPage(context, { selector: scenario.ready });
    await page.goto(base + scenario.path);
    await page.waitFor("window.__perf?.ready");
    await sleep(1_500);
    const result = await run(page, context);
    checkPage(page, true, scenario);
    await page.close();
    return result;
  });
}

function checkPage(page: Page, ready: number | boolean, scenario: Scenario) {
  if (!ready || page.network.errors.length) {
    throw new Error(`${scenario.path}: ${page.network.errors[0] ?? "the main content never appeared"}`);
  }
}

function quantile(values: number[], portion: number) {
  const sorted = [...values].sort((left, right) => left - right);
  const position = portion * (sorted.length - 1);
  const index = Math.floor(position);
  return index + 1 < sorted.length ? sorted[index] + (position - index) * (sorted[index + 1] - sorted[index]) : sorted[index];
}

const spread = (values: number[]) => quantile(values, 0.75) - quantile(values, 0.25);

// Two-sided Mann-Whitney rank-sum p-value, counted exactly for small samples.
function rankSumP(before: number[], after: number[]) {
  const all = [...before.map((value) => [value, true] as const), ...after.map((value) => [value, false] as const)].sort((left, right) => left[0] - right[0]);
  let rank = 0;
  for (let start = 0; start < all.length;) {
    let end = start;
    while (end < all.length && all[end][0] === all[start][0]) end += 1;
    rank += all.slice(start, end).filter(([, mine]) => mine).length * ((start + end + 1) / 2);
    start = end;
  }
  const top = (all.length * (all.length + 1)) / 2;
  const ways = Array.from({ length: before.length + 1 }, () => new Float64Array(top + 1));
  ways[0][0] = 1;
  for (let value = 1; value <= all.length; value += 1) {
    for (let count = Math.min(before.length, value); count > 0; count -= 1) {
      for (let sum = top; sum >= value; sum -= 1) ways[count][sum] += ways[count - 1][sum - value];
    }
  }
  const mean = (before.length * (all.length + 1)) / 2;
  const total = ways[before.length].reduce((sum, count) => sum + count, 0);
  return ways[before.length].reduce((sum, count, value) => (Math.abs(value - mean) >= Math.abs(rank - mean) - 1e-9 ? sum + count : sum), 0) / total;
}

// "real" needs a change larger than both spreads and p < 0.01.
function isReal(before: number[], after: number[]) {
  const [from, to] = [quantile(before, 0.5), quantile(after, 0.5)];
  const change = Math.abs(to - from);
  return change > Math.max(spread(before), spread(after)) && rankSumP(before, after) < 0.01;
}

const show = (value: number) => (Math.abs(value) >= 100 ? value.toFixed(0) : Math.abs(value) >= 1 ? value.toFixed(2) : value.toFixed(4));

function report(name: string, results: Metrics[][]) {
  console.log(`\n${name}  (median ± interquartile range, ${results[0].length} runs)`);
  for (const metric of Object.keys(results[0][0])) {
    const columns = results.map((runs) => runs.map((run) => run[metric]));
    const cells = columns.map((values) => `${show(quantile(values, 0.5))} ± ${show(spread(values))}`.padEnd(20));
    const [before, after] = columns;
    const from = quantile(before, 0.5);
    const change = after ? `${from ? `${(((quantile(after, 0.5) - from) / from) * 100).toFixed(1)}%` : ""}`.padEnd(9) + (isReal(before, after) ? "real" : "within noise") : "";
    console.log(`  ${metric.padEnd(28)}${cells.join("")}${change}`);
  }
}

async function compareScreenshots(chrome: Chrome, bases: string[], out: string) {
  mkdirSync(out, { recursive: true });
  for (const shot of SHOTS) {
    const [path, label] = shot.split(" > ");
    for (const theme of ["dark", "light"]) {
      for (const mobile of [false, true]) {
        const images: string[] = [];
        for (const [index, base] of bases.entries()) {
          images.push(await chrome.inContext(async (context) => {
            const page = await chrome.openPage(context, { mobile });
            await page.call("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("hl-stats.theme", "${theme}")` });
            await page.goto(`${base}${path}${path.includes("?") ? "&" : "?"}frozen`);
            await sleep(3_500);
            if (label) {
              await page.evaluate(`${findButton(label)}.click()`);
              await sleep(1_000);
            }
            // Grow the window to the page and let the charts settle. Capturing
            // beyond the window instead resizes them mid-shot and can lose them.
            const { cssContentSize } = await page.call("Page.getLayoutMetrics");
            await page.resize(Math.min(Math.ceil(cssContentSize.height), 4_000));
            await sleep(1_000);
            const { data } = await page.call("Page.captureScreenshot", { format: "png" });
            const file = `${shot.replace(/0x\w+/, "address").replace(/\W+/g, "_").slice(1)}-${theme}-${mobile ? "mobile" : "desktop"}-${index ? "after" : "before"}.png`;
            writeFileSync(join(out, file), Buffer.from(data, "base64"));
            await page.close();
            return data;
          }));
        }
        const { different, largest } = await chrome.inContext(async (context) => {
          const page = await chrome.openPage(context);
          return page.evaluate<{ different: number; largest: number }>(`(async () => {
            const pixels = async (data) => {
              const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))]));
              const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d");
              canvas.drawImage(image, 0, 0);
              return canvas.getImageData(0, 0, image.width, image.height);
            };
            const [before, after] = [await pixels("${images[0]}"), await pixels("${images[1]}")];
            if (before.width !== after.width || before.height !== after.height) return { different: 100, largest: 255 };
            let count = 0, largest = 0;
            for (let at = 0; at < before.data.length; at += 4) {
              const gap = Math.max(...[0, 1, 2].map((channel) => Math.abs(before.data[at + channel] - after.data[at + channel])));
              if (gap > 8) count += 1;
              if (gap > largest) largest = gap;
            }
            return { different: (count / (before.data.length / 4)) * 100, largest };
          })()`);
        });
        console.log(`${shot.padEnd(58)} ${theme.padEnd(5)} ${mobile ? "mobile " : "desktop"} ${different.toFixed(4)}% of pixels differ, largest channel gap ${largest}`);
      }
    }
  }
}

const { values: flags, positionals: [mode = "measure"] } = parseArgs({
  allowPositionals: true,
  options: {
    only: { type: "string" }, vs: { type: "string" }, build: { type: "string" }, json: { type: "string" }, port: { type: "string", default: "0" },
    out: { type: "string", default: join(tmpdir(), "hl-perf-shots") }, runs: { type: "string", short: "n", default: "10" },
  },
});
const names = flags.only?.split(",") ?? Object.keys(SCENARIOS);
const unknown = names.find((name) => !SCENARIOS[name]);
if (unknown || !["measure", "shots", "serve", "open"].includes(mode)) {
  console.error(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 15).join("\n"));
  console.error(`\nScenarios: ${Object.keys(SCENARIOS).join(", ")}`);
  process.exit(2);
}
const missing = [flags.vs, flags.build].find((directory) => directory && !existsSync(join(directory, "index.html")));
if (missing) {
  console.error(`No build in ${missing}`);
  process.exit(2);
}

const scratch = mkdtempSync(join(tmpdir(), "hl-perf-build-"));
let build = flags.build;
if (!build) {
  build = join(scratch, "dist");
  // The same output as scripts/build-pages.sh, but outside the project.
  const result = spawnSync("bun", ["run", "build", "--outDir", build], { cwd: PROJECT, stdio: ["ignore", "ignore", "inherit"] });
  if (result.status !== 0) {
    process.exit(1);
  }
  copyFileSync(join(PROJECT, "_headers"), join(build, "_headers"));
}
const servers = await Promise.all((flags.vs ? [flags.vs, build] : [build]).map((directory, index) => serve(directory, Number(flags.port) && Number(flags.port) + index)));
const bases = servers.map((server) => server.url);
const interrupted = new Promise((done) => process.once("SIGINT", done));
// Ctrl-C also ends Chrome, and a page that is gone never answers.
const untilInterrupted = <T>(work: Promise<T>) => Promise.race([work, interrupted.then(() => Promise.reject(new Error("Interrupted")))]);
let chrome: Chrome | undefined;

try {
  if (mode === "serve") {
    console.log(bases.join("\n"));
    await interrupted;
  } else {
    chrome = await launchChrome();
  }
  if (chrome && mode === "shots") {
    await untilInterrupted(compareScreenshots(chrome, bases.length > 1 ? bases : [bases[0], bases[0]], flags.out));
    console.log(`images in ${flags.out}`);
  } else if (chrome && mode === "open") {
    const browser = chrome;
    const scenario = SCENARIOS[names[0]];
    await withReadyPage(browser, bases[bases.length - 1], scenario, async (page, context) => {
      if (scenario.hidden) {
        await hide(browser, page, context);
      }
      console.log(browser.pid);
      await interrupted;
    });
  } else if (chrome && mode === "measure") {
    const all: Record<string, Metrics[][]> = {};
    for (const name of names) {
      const scenario = SCENARIOS[name];
      const results = bases.map<Metrics[]>(() => []);
      await untilInterrupted(scenario.run(chrome, bases[0], scenario)); // warms up Chrome and the server; not counted
      for (let run = 0; run < Number(flags.runs); run += 1) {
        const order = run % 2 ? [...bases.keys()].reverse() : [...bases.keys()];
        for (const index of order) {
          results[index].push(await untilInterrupted(scenario.run(chrome, bases[index], scenario)));
        }
      }
      report(name, results);
      all[name] = results;
    }
    if (flags.json) {
      writeFileSync(flags.json, JSON.stringify(all));
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await chrome?.close();
  servers.forEach((server) => server.close());
  rmSync(scratch, { recursive: true, force: true });
}
process.exit();
