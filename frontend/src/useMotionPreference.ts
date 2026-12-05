import { useState } from "react";

// Keep the preference set by the original dashboard control.
const storageKey = "learnflow.dashboard.motion";

export function useMotionPreference() {
  const [paused, setPaused] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === "paused";
    } catch {
      return false;
    }
  });

  return {
    state: paused ? "paused" as const : "playing" as const,
    toggle() {
      const next = !paused;
      setPaused(next);
      try {
        localStorage.setItem(storageKey, next ? "paused" : "playing");
      } catch {
        // The preference still works for the current page when storage is blocked.
      }
    },
  };
}
