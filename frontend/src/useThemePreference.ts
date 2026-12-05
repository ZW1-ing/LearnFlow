import { useEffect, useLayoutEffect, useState } from "react";

export type ThemePreference = "light" | "dark" | "system";

const storageKey = "learnflow.theme";
const systemQuery = "(prefers-color-scheme: dark)";

function parsePreference(value: string | null): ThemePreference {
  return value === "light" || value === "system" ? value : "dark";
}

function readPreference(): ThemePreference {
  try {
    return parsePreference(window.localStorage.getItem(storageKey));
  } catch {
    return "dark";
  }
}

export function useThemePreference() {
  const [preference, setPreference] = useState(readPreference);

  useLayoutEffect(() => {
    const media = window.matchMedia?.(systemQuery);
    const apply = () => {
      const theme = preference === "system" ? (media?.matches ? "dark" : "light") : preference;
      document.documentElement.dataset.theme = theme;
      document.querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", theme === "dark" ? "#10151e" : "#f4f6f2");
    };
    apply();
    if (preference !== "system" || !media) return;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [preference]);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) setPreference(readPreference());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  const choose = (next: ThemePreference) => {
    setPreference(next);
    try {
      window.localStorage.setItem(storageKey, next);
    } catch { /* still apply the choice this session */ }
  };

  return { preference, choose };
}
