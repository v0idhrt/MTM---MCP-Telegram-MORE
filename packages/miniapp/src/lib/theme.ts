import { useEffect, useState } from "react";
import { getTg } from "./tg";

export interface ChatTheme {
  bg: string;
  bg2: string;
  bg3: string;
  text: string;
  textMuted: string;
  bubbleUser: string;
  bubbleUserText: string;
  bubbleClaude: string;
  border: string;
  accent: string;
  accentText: string;
  link: string;
  danger: string;
  success: string;
  scheme: "light" | "dark";
}

const LIGHT: ChatTheme = {
  bg: "#ffffff",
  bg2: "#f5f5f7",
  bg3: "#ebebef",
  text: "#0b1220",
  textMuted: "#7a8694",
  bubbleUser: "#007aff",
  bubbleUserText: "#ffffff",
  bubbleClaude: "#eef0f3",
  border: "rgba(11,18,32,0.08)",
  accent: "#007aff",
  accentText: "#ffffff",
  link: "#0a66c2",
  danger: "#e5484d",
  success: "#22c55e",
  scheme: "light",
};

const DARK: ChatTheme = {
  bg: "#17212b",
  bg2: "#1e2a36",
  bg3: "#243140",
  text: "#ffffff",
  textMuted: "#8a99a8",
  bubbleUser: "#3b82f6",
  bubbleUserText: "#ffffff",
  bubbleClaude: "#243140",
  border: "rgba(255,255,255,0.08)",
  accent: "#3b82f6",
  accentText: "#ffffff",
  link: "#5b8def",
  danger: "#ff6369",
  success: "#3ddc84",
  scheme: "dark",
};

export const lightTheme: ChatTheme = LIGHT;
export const darkTheme: ChatTheme = DARK;

export function useAppTheme(): ChatTheme {
  const [theme, setTheme] = useState<ChatTheme>(() => readTheme());
  useEffect(() => {
    const tg = getTg();
    if (!tg) return;
    const handler = (): void => setTheme(readTheme());
    const events = (tg as unknown as { onEvent?: (e: string, h: () => void) => void }).onEvent;
    if (typeof events === "function") events.call(tg, "themeChanged", handler);
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--tg-theme-bg-color", theme.bg);
    root.style.setProperty("--tg-theme-text-color", theme.text);
    root.style.setProperty("--tg-theme-hint-color", theme.textMuted);
    root.style.setProperty("--tg-theme-link-color", theme.link);
  }, [theme]);
  return theme;
}

function readTheme(): ChatTheme {
  const tg = getTg();
  if (!tg) return DARK;
  const base = tg.colorScheme === "dark" ? DARK : LIGHT;
  const p = tg.themeParams ?? {};
  return {
    ...base,
    bg: p.bg_color ?? base.bg,
    bg2: p.secondary_bg_color ?? base.bg2,
    text: p.text_color ?? base.text,
    textMuted: p.hint_color ?? base.textMuted,
    accent: p.button_color ?? base.accent,
    accentText: p.button_text_color ?? base.accentText,
    link: p.link_color ?? base.link,
    bubbleUser: p.button_color ?? base.bubbleUser,
    bubbleUserText: p.button_text_color ?? base.bubbleUserText,
  };
}
