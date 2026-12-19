"use client";

// Day / night: "dark", "light", or "auto" — follow the operating system's appearance and switch
// live when it changes (macOS going dark at sunset, a Windows schedule). The chosen skin is
// untouched either way: the mode only picks which half of it is shown (see appearance.ts).
//
// Stored in localStorage "theme" as before; a missing value still means dark. Both the stored mode
// and the system preference are external stores, read with useSyncExternalStore so a change in
// either (another tab, the OS) re-renders without a setState-in-effect round trip.

import { createContext, useContext, useEffect, useSyncExternalStore } from "react";

export type ThemeMode = "dark" | "light" | "auto";

interface ThemeCtx {
  /** The half being shown right now — in "auto", whatever the system currently prefers. */
  dark: boolean;
  /** Pick a fixed half. Leaves "auto". */
  setDark: (v: boolean) => void;
  mode: ThemeMode;
  setMode: (m: ThemeMode) => void;
}

const Ctx = createContext<ThemeCtx>({ dark: true, setDark: () => {}, mode: "dark", setMode: () => {} });

const KEY = "theme";
const EVENT = "opengsc-theme";
const QUERY = "(prefers-color-scheme: dark)";

const readMode = (): ThemeMode => {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "auto" ? v : "dark";
  } catch { return "dark"; }
};
const subscribeMode = (cb: () => void) => {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => { window.removeEventListener(EVENT, cb); window.removeEventListener("storage", cb); };
};
const readSystemDark = () => window.matchMedia(QUERY).matches;
const subscribeSystem = (cb: () => void) => {
  const mq = window.matchMedia(QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const mode = useSyncExternalStore(subscribeMode, readMode, () => "dark" as ThemeMode);
  const systemDark = useSyncExternalStore(subscribeSystem, readSystemDark, () => true);
  const dark = mode === "auto" ? systemDark : mode === "dark";

  // The DOM attribute is the external system here; the boot script in layout.tsx set it before
  // paint, this keeps it in step afterwards (mode changes, and the OS flipping under "auto").
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  }, [dark]);

  const setMode = (m: ThemeMode) => {
    try { localStorage.setItem(KEY, m); } catch { /* private mode */ }
    window.dispatchEvent(new Event(EVENT));
  };
  const setDark = (v: boolean) => setMode(v ? "dark" : "light");

  return <Ctx.Provider value={{ dark, setDark, mode, setMode }}>{children}</Ctx.Provider>;
}

export const useTheme = () => useContext(Ctx);
