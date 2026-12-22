import { lazy } from "react";
import { getBrowserStorage } from "./safeStorage.js";

const RELOAD_KEY = "qf-page-load-reload-at";
const RELOAD_COOLDOWN_MS = 10_000;

// A tab still running an old build asks for page files that a newer deploy
// removed. The host answers with index.html, the import fails, and React
// unmounts the whole app, leaving a blank page. Reloading once picks up the
// new build; the cooldown stops a reload loop when the failure is real.
export function loadWithReloadOnce(load, { storage, reload, now = Date.now } = {}) {
  return load().catch((error) => {
    let lastReloadAt = 0;
    try {
      lastReloadAt = Number(storage?.getItem(RELOAD_KEY)) || 0;
    } catch {
      // Storage can be unavailable; fall through and reload anyway.
    }

    if (!reload || now() - lastReloadAt < RELOAD_COOLDOWN_MS) {
      throw error;
    }

    try {
      storage?.setItem(RELOAD_KEY, String(now()));
    } catch {
      // Without storage the cooldown can't be recorded; still reload once.
    }
    reload();
    return new Promise(() => {});
  });
}

// Counts finished chunks so PromptSuspense can render as soon as one arrives.
const loadListeners = new Set();
let loadedCount = 0;

export function subscribeToLoads(listener) {
  loadListeners.add(listener);
  return () => loadListeners.delete(listener);
}

export function getLoadedCount() {
  return loadedCount;
}

// React.lazy that reports when its code is in. The report waits for a new task,
// because React records the loaded component only after this promise settles.
export function lazyPart(load) {
  return lazy(async () => {
    const module = await load();
    setTimeout(() => {
      loadedCount += 1;
      loadListeners.forEach((listener) => listener());
    });
    return module;
  });
}

// lazyPart for something a page always shows, such as its chart. The download
// starts with the page's own code instead of after the page's data has arrived.
export function eagerPart(load) {
  // A failure is reported when the part renders and asks again.
  load().catch(() => {});
  return lazyPart(load);
}

export function lazyPage(load) {
  return lazyPart(() =>
    loadWithReloadOnce(load, {
      storage: getBrowserStorage("sessionStorage"),
      reload: typeof window !== "undefined" ? () => window.location.reload() : null,
    }),
  );
}
