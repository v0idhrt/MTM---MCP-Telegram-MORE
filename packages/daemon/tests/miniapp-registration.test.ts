import { expect, test } from "bun:test";
import { setMiniAppUrl, type FetchLike } from "../src/bot/miniapp-registration";

test("setMiniAppUrl calls setChatMenuButton with correct body", async () => {
  const calls: Array<{ url: string; body: string | null }> = [];
  const fakeFetch: FetchLike = async (url, init) => {
    calls.push({
      url: String(url),
      body: typeof init?.body === "string" ? init.body : null,
    });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  await setMiniAppUrl({
    botToken: "1:t",
    url: "https://x.trycloudflare.com",
    fetchImpl: fakeFetch,
  });
  expect(calls[0]!.url).toContain("/bot1:t/setChatMenuButton");
  const body = JSON.parse(calls[0]!.body!) as {
    menu_button: { web_app: { url: string } };
  };
  expect(body.menu_button.web_app.url).toBe("https://x.trycloudflare.com");
});
