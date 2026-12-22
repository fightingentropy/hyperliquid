import { useEffect, useState } from "react";

// The current time, updated every `intervalMs` while the tab is visible. A
// hidden tab stops ticking and catches up the moment it is shown again.
export function useNow(intervalMs) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let timer;
    const tick = () => setNow(Date.now());
    const start = () => {
      timer = window.setInterval(tick, intervalMs);
    };
    const handleVisibilityChange = () => {
      window.clearInterval(timer);
      if (!document.hidden) {
        tick();
        start();
      }
    };

    if (!document.hidden) {
      start();
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.clearInterval(timer);
    };
  }, [intervalMs]);

  return now;
}
