import { useEffect, useState } from "react";
import { getTg } from "../../lib/tg";

export interface ChatTheme {
  bg: string;
  bg2: string;
  text: string;
  textMuted: string;
  bubbleUser: string;
  bubbleUserText: string;
  bubbleClaude: string;
  border: string;
  accent: string;
  accentText: string;
  scheme: "light" | "dark";
}

const LIGHT: ChatTheme = {
  bg: "#ffffff", bg2: "#f5f5f7", text: "#111111", textMuted: "#888888",
  bubbleUser: "#007aff", bubbleUserText: "#ffffff", bubbleClaude: "#f1f1f3",
  border: "rgba(0,0,0,0.08)", accent: "#007aff", accentText: "#ffffff",
  scheme: "light",
};
const DARK: ChatTheme = {
  bg: "#17212b", bg2: "#1e2a36", text: "#ffffff", textMuted: "#8a99a8",
  bubbleUser: "#3b82f6", bubbleUserText: "#ffffff", bubbleClaude: "#243140",
  border: "rgba(255,255,255,0.10)", accent: "#3b82f6", accentText: "#ffffff",
  scheme: "dark",
};

export function useChatTheme(): ChatTheme {
  const [theme, setTheme] = useState<ChatTheme>(() => readTheme());
  useEffect(() => {
    const tg = getTg();
    if (!tg) return;
    const handler = () => setTheme(readTheme());
    const events = (tg as unknown as { onEvent?: (e: string, h: () => void) => void }).onEvent;
    if (typeof events === "function") events.call(tg, "themeChanged", handler);
  }, []);
  return theme;
}

function readTheme(): ChatTheme {
  const tg = getTg();
  if (!tg) return LIGHT;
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
    bubbleUser: p.button_color ?? base.bubbleUser,
    bubbleUserText: p.button_text_color ?? base.bubbleUserText,
  };
}
