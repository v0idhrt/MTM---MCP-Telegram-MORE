import { useEffect, useState } from "react";
import { getTg } from "./tg";
import { ApiClient } from "./api";

export function useAuth(api: ApiClient): {
  status: "loading" | "ok" | "error";
  error?: string;
} {
  const [status, setStatus] = useState<"loading" | "ok" | "error">("loading");
  const [error, setError] = useState<string>();
  useEffect(() => {
    const tg = getTg();
    if (!tg) {
      setStatus("error");
      setError("не запущено внутри Telegram");
      return;
    }
    tg.ready();
    tg.expand();
    api
      .authenticate(tg.initData)
      .then(() => setStatus("ok"))
      .catch((e: unknown) => {
        setStatus("error");
        setError(String(e));
      });
  }, [api]);
  return { status, error };
}
