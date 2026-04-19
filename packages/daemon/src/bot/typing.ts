import type { Api } from "grammy";

const INTERVAL_MS = 4000;
const MAX_DURATION_MS = 20_000;

export class TypingManager {
  private timers = new Map<string, ReturnType<typeof setInterval>>();

  constructor(private api: Api) {}

  start(chatId: string): void {
    this.stop(chatId);
    const numericId = Number(chatId);
    const send = () => {
      this.api.sendChatAction(numericId, "typing").catch(() => {});
    };
    send();
    const expiresAt = Date.now() + MAX_DURATION_MS;
    const interval = setInterval(() => {
      if (Date.now() >= expiresAt) {
        this.stop(chatId);
        return;
      }
      send();
    }, INTERVAL_MS);
    this.timers.set(chatId, interval);
  }

  stop(chatId: string): void {
    const t = this.timers.get(chatId);
    if (!t) return;
    clearInterval(t);
    this.timers.delete(chatId);
  }
}
