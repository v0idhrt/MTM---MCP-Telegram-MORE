export interface TgWebApp {
  initData: string;
  initDataUnsafe: { user?: { id: number; username?: string } };
  ready: () => void;
  expand: () => void;
  themeParams: Record<string, string>;
  colorScheme: "light" | "dark";
}

export function getTg(): TgWebApp | null {
  const w = (globalThis as { Telegram?: { WebApp?: TgWebApp } }).Telegram
    ?.WebApp;
  return w ?? null;
}
