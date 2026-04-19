import { useState } from "react";
import type { ChatTheme } from "./lib/theme";
import type { ChatAttachment } from "@mcp-tg/shared";

export interface ComposerProps {
  theme: ChatTheme;
  onSend: (text: string, attachments: ChatAttachment[]) => Promise<boolean>;
  draftKey: string;
  // optional slot — Slice 5 will plug attach UI here
  slot?: React.ReactNode;
  pendingAttachments?: ChatAttachment[];
  onClearAttachments?: () => void;
}

export function Composer({ theme, onSend, draftKey, slot, pendingAttachments, onClearAttachments }: ComposerProps) {
  const [text, setText] = useState<string>(() => localStorage.getItem(draftKey) ?? "");
  const [busy, setBusy] = useState(false);

  const handleChange = (v: string) => {
    setText(v);
    localStorage.setItem(draftKey, v);
  };

  const submit = async () => {
    const t = text.trim();
    if (!t && !(pendingAttachments?.length)) return;
    setBusy(true);
    const ok = await onSend(t, pendingAttachments ?? []);
    setBusy(false);
    if (ok) {
      handleChange("");
      onClearAttachments?.();
    }
  };

  return (
    <div style={{
      borderTop: `1px solid ${theme.border}`,
      padding: 8,
      background: theme.bg2,
      display: "flex",
      flexDirection: "column",
      gap: 6,
    }}>
      {slot}
      <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
        <textarea
          value={text}
          onChange={(e) => handleChange(e.target.value)}
          placeholder="Сообщение…"
          rows={1}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void submit();
            }
          }}
          style={{
            flex: 1, resize: "none", minHeight: 32, maxHeight: 140,
            border: `1px solid ${theme.border}`, borderRadius: 18,
            padding: "6px 12px", background: theme.bg, color: theme.text,
            fontSize: 13, fontFamily: "inherit",
          }}
        />
        <button disabled={busy} onClick={submit} style={{
          width: 32, height: 32, border: "none", borderRadius: "50%",
          background: theme.accent, color: theme.accentText, fontSize: 14,
          cursor: busy ? "wait" : "pointer",
        }}>▲</button>
      </div>
    </div>
  );
}
