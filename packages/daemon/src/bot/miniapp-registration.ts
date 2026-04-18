export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface SetMiniAppUrlInput {
  botToken: string;
  url: string;
  fetchImpl?: FetchLike;
}

export async function setMiniAppUrl(input: SetMiniAppUrlInput): Promise<void> {
  const f: FetchLike = input.fetchImpl ?? ((u, i) => fetch(u, i));
  const res = await f(
    `https://api.telegram.org/bot${input.botToken}/setChatMenuButton`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        menu_button: {
          type: "web_app",
          text: "Open",
          web_app: { url: input.url },
        },
      }),
    },
  );
  const j = (await res.json()) as { ok: boolean; description?: string };
  if (!j.ok) throw new Error(`Telegram API: ${j.description ?? "unknown"}`);
}
