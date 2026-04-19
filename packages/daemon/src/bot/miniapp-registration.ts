export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface SetMiniAppUrlInput {
  botToken: string;
  url: string;
  chatIds?: number[];
  fetchImpl?: FetchLike;
}

async function postMenuButton(
  f: FetchLike,
  botToken: string,
  url: string,
  chatId: number | null,
): Promise<{ ok: boolean; description?: string }> {
  const body: Record<string, unknown> = {
    menu_button: {
      type: "web_app",
      text: "Open",
      web_app: { url },
    },
  };
  if (chatId != null) body.chat_id = chatId;
  const res = await f(
    `https://api.telegram.org/bot${botToken}/setChatMenuButton`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  return (await res.json()) as { ok: boolean; description?: string };
}

export async function setMiniAppUrl(input: SetMiniAppUrlInput): Promise<void> {
  const f: FetchLike = input.fetchImpl ?? ((u, i) => fetch(u, i));

  const defaultResult = await postMenuButton(f, input.botToken, input.url, null);
  if (!defaultResult.ok) {
    throw new Error(`Telegram API: ${defaultResult.description ?? "unknown"}`);
  }

  if (input.chatIds && input.chatIds.length > 0) {
    await Promise.all(
      input.chatIds.map(async (id) => {
        try {
          await postMenuButton(f, input.botToken, input.url, id);
        } catch {
          // Per-chat failures (e.g. user blocked the bot) are tolerated —
          // the default button is already updated.
        }
      }),
    );
  }
}
