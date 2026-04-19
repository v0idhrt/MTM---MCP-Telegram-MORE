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

test("setMiniAppUrl with chatIds also updates per-chat buttons", async () => {
  const calls: Array<{ body: string | null }> = [];
  const fakeFetch: FetchLike = async (_url, init) => {
    calls.push({ body: typeof init?.body === "string" ? init.body : null });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  await setMiniAppUrl({
    botToken: "1:t",
    url: "https://new.example",
    chatIds: [100, 200],
    fetchImpl: fakeFetch,
  });
  expect(calls.length).toBe(3);
  const bodies = calls.map((c) => JSON.parse(c.body!) as { chat_id?: number });
  expect(bodies.filter((b) => b.chat_id === undefined).length).toBe(1);
  const perChat = bodies.map((b) => b.chat_id).filter((x): x is number => typeof x === "number").sort();
  expect(perChat).toEqual([100, 200]);
});

test("setMiniAppUrl swallows per-chat errors so default still succeeds", async () => {
  let callIdx = 0;
  const fakeFetch: FetchLike = async () => {
    callIdx++;
    if (callIdx === 2) {
      return new Response(JSON.stringify({ ok: false, description: "bot blocked" }), { status: 403 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  // Must not throw — per-chat failure is tolerated.
  await setMiniAppUrl({
    botToken: "1:t",
    url: "https://x.example",
    chatIds: [999],
    fetchImpl: fakeFetch,
  });
});
