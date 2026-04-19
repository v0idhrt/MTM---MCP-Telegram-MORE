import { useEffect, useRef, useState } from "react";
import type { ChatTheme } from "../lib/theme";
import type { ChatAttachment } from "@mcp-tg/shared";

export interface ComposerProps {
  theme: ChatTheme;
  onSend: (text: string, attachments: ChatAttachment[]) => Promise<boolean>;
  draftKey: string;
  onPickFiles?: (files: FileList) => void;
  pendingAttachments?: ChatAttachment[];
  onClearAttachments?: () => void;
  attachmentsSlot?: React.ReactNode;
}

export function Composer({
  theme,
  onSend,
  draftKey,
  onPickFiles,
  pendingAttachments,
  onClearAttachments,
  attachmentsSlot,
}: ComposerProps) {
  const [text, setText] = useState<string>(() => localStorage.getItem(draftKey) ?? "");
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setText(localStorage.getItem(draftKey) ?? "");
  }, [draftKey]);

  const handleChange = (v: string): void => {
    setText(v);
    localStorage.setItem(draftKey, v);
  };

  const submit = async (): Promise<void> => {
    const trimmed = text.trim();
    if (!trimmed && !(pendingAttachments?.length)) return;
    setBusy(true);
    const ok = await onSend(trimmed, pendingAttachments ?? []);
    setBusy(false);
    if (ok) {
      handleChange("");
      onClearAttachments?.();
    }
  };

  const canSend = (text.trim().length > 0 || (pendingAttachments?.length ?? 0) > 0) && !busy;

  return (
    <div
      style={{
        borderTop: `1px solid ${theme.border}`,
        padding: "8px 10px",
        paddingBottom: "calc(8px + env(safe-area-inset-bottom))",
        background: theme.bg,
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      {attachmentsSlot}
      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          gap: 4,
          background: theme.bg2,
          border: `1px solid ${theme.border}`,
          borderRadius: 22,
          padding: 4,
        }}
      >
        {onPickFiles && (
          <>
            <button
              type="button"
              aria-label="Прикрепить файл"
              onClick={() => fileInput.current?.click()}
              style={{
                width: 36,
                height: 36,
                flexShrink: 0,
                background: "transparent",
                border: "none",
                color: theme.textMuted,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                borderRadius: "50%",
              }}
            >
              <PaperclipIcon />
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              style={{ display: "none" }}
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) onPickFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </>
        )}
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
            flex: 1,
            minWidth: 0,
            resize: "none",
            minHeight: 36,
            maxHeight: 140,
            border: "none",
            outline: "none",
            padding: "8px 6px",
            background: "transparent",
            color: theme.text,
            fontSize: 14,
            lineHeight: 1.4,
            fontFamily: "inherit",
          }}
        />
        <button
          type="button"
          disabled={!canSend}
          onClick={() => void submit()}
          aria-label="Отправить"
          style={{
            width: 36,
            height: 36,
            flexShrink: 0,
            border: "none",
            borderRadius: "50%",
            background: canSend ? theme.accent : "transparent",
            color: canSend ? theme.accentText : theme.textMuted,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            transition: "background 150ms ease, color 150ms ease",
            opacity: busy ? 0.7 : 1,
          }}
        >
          <SendIcon />
        </button>
      </div>
    </div>
  );
}

function PaperclipIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M3.4 20.4l17.45-7.48a1 1 0 000-1.84L3.4 3.6a1 1 0 00-1.39 1.18L4 11l9 1-9 1-1.99 6.22a1 1 0 001.39 1.18z"
        fill="currentColor"
      />
    </svg>
  );
}
