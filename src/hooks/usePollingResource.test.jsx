// @vitest-environment happy-dom
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePollingResource } from "./usePollingResource";

let root;
let host;
let commits;

function Probe({ name, request, enabled = true }) {
  const { data, retry, isLoading, error } = usePollingResource(request, [name], { enabled });
  useLayoutEffect(() => {
    commits.push([name, data]);
  }, [name, data]);
  return <button onClick={retry}>{isLoading ? "Loading" : data}{error?.message}</button>;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  root = createRoot(host);
  commits = [];
});

afterEach(async () => {
  await act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("never commits another selection's data and ignores late results after switching", async () => {
  const pending = Promise.withResolvers();
  await act(async () => root.render(<Probe name="A" request={async () => "first"} />));
  await act(async () => root.render(<Probe name="B" request={() => pending.promise} />));
  expect(host.textContent).toBe("Loading");
  await act(async () => root.render(<Probe name="C" request={async () => "third"} />));
  await act(async () => pending.resolve("late"));
  expect(host.textContent).toBe("third");
  expect(commits).toEqual([["A", null], ["A", "first"], ["B", null], ["C", null], ["C", "third"]]);
});

it("keeps data on a failed retry and clears it when the resource is disabled", async () => {
  const request = vi.fn().mockResolvedValueOnce("success").mockRejectedValueOnce(new Error(" (offline)"));
  await act(async () => root.render(<Probe name="A" request={request} />));
  await act(async () => host.querySelector("button").click());
  expect(host.textContent).toBe("success (offline)");
  expect(request).toHaveBeenLastCalledWith({ isRetry: true });
  await act(async () => root.render(<Probe name="A" request={request} enabled={false} />));
  expect(host.textContent).toBe("");
  await act(async () => host.querySelector("button").click());
  expect(request).toHaveBeenCalledTimes(2);
});
