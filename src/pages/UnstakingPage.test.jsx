// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import UnstakingPage from "./UnstakingPage";

const START = Date.UTC(2026, 0, 5, 12);
const user = (digit) => `0x${String(digit).repeat(40)}`;

let host;
let root;
let hidden;

beforeEach(async () => {
  vi.useFakeTimers({ now: START });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal("fetch", async (url, init) => {
    if (url.endsWith("/unstakingQueue")) {
      return Response.json([
        { time: START + 3_000, user: user(1), wei: 5e8 },
        { time: START + 90_000, user: user(2), wei: 7e8 },
      ]);
    }
    if (url.endsWith("/globalAliases")) return Response.json({ [user(2)]: "Two" });
    return Response.json(JSON.parse(init.body).type === "allMids" ? { HYPE: "30" } : []);
  });
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root.render(<MemoryRouter><UnstakingPage /></MemoryRouter>));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const pass = (ms) => act(async () => vi.advanceTimersByTimeAsync(ms));
const setHidden = (value) => act(async () => {
  hidden = value;
  document.dispatchEvent(new Event("visibilitychange"));
});
const rows = () => [...host.querySelectorAll("tbody tr")].map((row) => [
  row.querySelector("td span").textContent,
  row.querySelector("a").textContent,
  row.lastChild.textContent,
]);

it("counts down every second and drops a release once it unlocks", async () => {
  expect(rows()).toEqual([["3s", "0x1111…1111", "$150"], ["1m 30s", "Two0x2222…2222", "$210"]]);
  await pass(1_000);
  expect(rows().map(([gap]) => gap)).toEqual(["2s", "1m 29s"]);
  await pass(2_000);
  expect(rows().map(([gap]) => gap)).toEqual(["1m 27s"]);
  expect(host.textContent).toContain("1 pending · 1 wallets");
});

it("stops counting in a hidden tab and catches up when shown", async () => {
  await setHidden(true);
  await pass(10_000);
  expect(rows()).toHaveLength(2);
  await setHidden(false);
  expect(rows().map(([gap]) => gap)).toEqual(["1m 20s"]);
  await pass(1_000);
  expect(rows().map(([gap]) => gap)).toEqual(["1m 19s"]);
});
