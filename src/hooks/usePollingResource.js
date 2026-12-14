import { useCallback, useEffect, useRef, useState } from "react";

const RESOURCE_CACHE = new Map();
const RESOURCE_CACHE_MAX_ENTRIES = 150;

function readCachedResource(cacheKey, staleTimeMs) {
  if (!cacheKey || staleTimeMs <= 0) {
    return undefined;
  }

  const cachedEntry = RESOURCE_CACHE.get(cacheKey);
  if (!cachedEntry) {
    return undefined;
  }

  if (Date.now() - cachedEntry.timestamp >= staleTimeMs) {
    RESOURCE_CACHE.delete(cacheKey);
    return undefined;
  }

  return cachedEntry.data;
}

function writeCachedResource(cacheKey, data) {
  if (!cacheKey) {
    return;
  }

  RESOURCE_CACHE.set(cacheKey, {
    data,
    timestamp: Date.now(),
  });

  pruneResourceCache();
}

function pruneResourceCache() {
  if (RESOURCE_CACHE.size <= RESOURCE_CACHE_MAX_ENTRIES) {
    return;
  }

  const oldestEntries = [...RESOURCE_CACHE.entries()].sort(
    (left, right) => left[1].timestamp - right[1].timestamp,
  );
  const removeCount = RESOURCE_CACHE.size - RESOURCE_CACHE_MAX_ENTRIES;

  oldestEntries.slice(0, removeCount).forEach(([cacheKey]) => {
    RESOURCE_CACHE.delete(cacheKey);
  });
}

// Tags each load so a slow earlier response cannot overwrite a newer one.
export function createLatestLoadGate() {
  let latestId = 0;

  return {
    begin() {
      latestId += 1;
      return latestId;
    },
    isLatest(id) {
      return id === latestId;
    },
  };
}

export function usePollingResource(request, dependencies, options = {}) {
  const {
    enabled = true,
    intervalMs = 0,
    initialData = null,
    cacheKey = "",
    staleTimeMs = 0,
    pauseInBackground = intervalMs > 0,
  } = options;
  const requestRef = useRef(request);
  const retryRef = useRef(null);
  const retry = useCallback(() => retryRef.current?.(), []);
  requestRef.current = request;
  const dependencyKey = JSON.stringify(dependencies);
  const resourceKey = JSON.stringify([enabled, cacheKey || dependencyKey, staleTimeMs]);

  const buildInitialState = () => {
    const cachedData = readCachedResource(cacheKey, staleTimeMs);
    const hasLoaded = cachedData !== undefined;

    return {
      resourceKey,
      data: hasLoaded ? cachedData : initialData,
      error: null,
      isLoading: enabled && !hasLoaded,
      isRefreshing: false,
      hasLoaded,
    };
  };

  const [state, setState] = useState(buildInitialState);

  // Never let a new selection render or run effects with the previous key's data.
  // React retries this component immediately, before committing its children.
  if (state.resourceKey !== resourceKey) {
    setState(buildInitialState());
  }

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }

    let isActive = true;
    let intervalId;
    const loadGate = createLatestLoadGate();

    const load = async (reason) => {
      const loadId = loadGate.begin();

      if (reason === "initial") {
        const cachedData = readCachedResource(cacheKey, staleTimeMs);
        if (cachedData !== undefined) {
          setState({
            resourceKey,
            data: cachedData,
            error: null,
            isLoading: false,
            isRefreshing: false,
            hasLoaded: true,
          });
          return;
        }
      }

      setState((previous) => ({
        ...previous,
        isLoading: !previous.hasLoaded,
        isRefreshing: previous.hasLoaded,
        error: null,
      }));

      try {
        const data = await requestRef.current({ isRetry: reason === "retry" });

        if (!isActive || !loadGate.isLatest(loadId)) {
          return;
        }

        writeCachedResource(cacheKey, data);
        setState({
          resourceKey,
          data,
          error: null,
          isLoading: false,
          isRefreshing: false,
          hasLoaded: true,
        });
      } catch (error) {
        if (!isActive || !loadGate.isLatest(loadId)) {
          return;
        }

        setState((previous) => ({
          ...previous,
          error,
          isLoading: false,
          isRefreshing: false,
        }));
      }
    };

    retryRef.current = () => load("retry");
    void load("initial");

    if (intervalMs > 0) {
      intervalId = window.setInterval(() => {
        if (pauseInBackground && typeof document !== "undefined" && document.hidden) {
          return;
        }

        void load("refresh");
      }, intervalMs);
    }

    const handleVisibilityChange = () => {
      if (!pauseInBackground || typeof document === "undefined" || document.hidden) {
        return;
      }

      void load("refresh");
    };

    if (pauseInBackground && typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    return () => {
      isActive = false;
      retryRef.current = null;
      if (intervalId) {
        window.clearInterval(intervalId);
      }
      if (pauseInBackground && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    };
  }, [enabled, intervalMs, pauseInBackground, cacheKey, staleTimeMs, dependencyKey, resourceKey]);

  return { ...state, retry };
}
