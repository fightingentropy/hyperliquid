import { readStorageItem, writeStorageItem } from "./safeStorage";

const THEME_KEY = "hl-stats.theme";

export function applyTheme(theme) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.classList.toggle("dark", theme === "dark");
}

export function initializeTheme() {
  applyTheme(readStorageItem(THEME_KEY) === "light" ? "light" : "dark");
}

export function saveTheme(theme) {
  applyTheme(theme);
  writeStorageItem(THEME_KEY, theme);
}
