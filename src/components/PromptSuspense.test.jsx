// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lazyPart } from "../lib/lazyPage";
import PromptSuspense from "./PromptSuspense";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe("PromptSuspense", () => {
  let container;
  let root;

  beforeEach(() => {
    // Outside act(), React schedules and throttles as it does in the browser.
    globalThis.IS_REACT_ACT_ENVIRONMENT = false;
    container = document.createElement("div");
    root = createRoot(container);
  });

  afterEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    await act(async () => root.unmount());
  });

  it("shows the fallback, then the component as soon as its code arrives", async () => {
    let arrive;
    const Part = lazyPart(() => new Promise((resolve) => { arrive = resolve; }));
    root.render(<PromptSuspense fallback="Loading"><Part text="Chart" /></PromptSuspense>);
    await pause(20);
    expect(container.textContent).toBe("Loading");

    arrive({ default: ({ text }) => <p>{text}</p> });
    await pause(60);
    expect(container.textContent).toBe("Chart");
    expect(container.querySelector("p").style.display).toBe("");
  });

  it("stays on the fallback while another part's code arrives", async () => {
    const Waiting = lazyPart(() => new Promise(() => {}));
    const Other = lazyPart(() => Promise.resolve({ default: () => "Other" }));
    root.render(
      <>
        <PromptSuspense fallback="Loading"><Waiting /></PromptSuspense>
        <PromptSuspense fallback="Soon">|<Other /></PromptSuspense>
      </>,
    );
    await pause(60);
    expect(container.textContent).toBe("Loading|Other");
  });
});
