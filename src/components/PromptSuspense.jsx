import { Suspense, useSyncExternalStore } from "react";
import { getLoadedCount, subscribeToLoads } from "../lib/lazyPage";

// Suspense for lazyPage and lazyPart components that shows them as soon as their
// code has loaded. Left alone, React keeps a fallback up for at least 300 ms
// before revealing what replaced it, which put 0.3 s into every first page view.
// That wait only applies to React's own retry, so this re-renders the boundary
// with a normal update when a chunk arrives.
export default function PromptSuspense({ fallback, children }) {
  "use no memo"; // Each load must retry Suspense even when its props are unchanged.
  useSyncExternalStore(subscribeToLoads, getLoadedCount, getLoadedCount);
  return <Suspense fallback={fallback}>{children}</Suspense>;
}
