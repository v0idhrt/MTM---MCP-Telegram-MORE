import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { TransformWrapper, TransformComponent } from "react-zoom-pan-pinch";
import type { ChatAttachment } from "@mcp-tg/shared";
import type { ChatTheme } from "./lib/theme";

export interface AttachmentTileProps {
  att: ChatAttachment;
  theme: ChatTheme;
  fileUrl: (id: string) => string;
  onRemove?: () => void;
  progress?: number; // 0..1
}

export function AttachmentTile({ att, theme, fileUrl, onRemove, progress }: AttachmentTileProps) {
  const isImage = (att.mime ?? "").startsWith("image/");
  const url = fileUrl(att.file_id);
  const [open, setOpen] = useState(false);

  const handleOpen = (): void => {
    if (isImage) setOpen(true);
    else window.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <>
      <div
        role="button"
        tabIndex={0}
        onClick={handleOpen}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") handleOpen(); }}
        style={{
          display: "flex", gap: 8, alignItems: "center",
          border: `1px solid ${theme.border}`, borderRadius: 8, padding: 6,
          background: theme.bg, fontSize: 12, color: theme.text,
          position: "relative", cursor: "pointer",
        }}
      >
        {isImage ? (
          <img src={url} alt={att.name ?? ""} style={{ width: 40, height: 40, objectFit: "cover", borderRadius: 4 }} />
        ) : (
          <div style={{
            width: 40, height: 40, borderRadius: 4, background: theme.bg2,
            display: "flex", alignItems: "center", justifyContent: "center", color: theme.textMuted,
          }}>📄</div>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {isImage ? "image" : (att.name ?? "file")}
          </div>
          <div style={{ color: theme.textMuted, fontSize: 11 }}>
            {(att.size / 1024).toFixed(1)} KB
          </div>
          {progress !== undefined && progress < 1 && (
            <div style={{ height: 2, background: theme.bg2, marginTop: 2 }}>
              <div style={{ width: `${Math.round(progress * 100)}%`, height: "100%", background: theme.accent }} />
            </div>
          )}
        </div>
        {onRemove && (
          <button
            onClick={(e) => { e.stopPropagation(); onRemove(); }}
            style={{
              background: "transparent", border: "none", color: theme.textMuted, fontSize: 16, cursor: "pointer",
            }}
          >×</button>
        )}
      </div>
      {open && isImage && <Lightbox url={url} alt={att.name ?? ""} onClose={() => setOpen(false)} />}
    </>
  );
}

interface LightboxProps {
  url: string;
  alt: string;
  onClose: () => void;
}

function Lightbox({ url, alt, onClose }: LightboxProps) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent): void => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return createPortal(
    <div
      role="dialog"
      aria-label="Attachment preview"
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.94)",
        zIndex: 9999,
        overscrollBehavior: "contain",
      }}
    >
      <TransformWrapper
        initialScale={1}
        minScale={1}
        maxScale={6}
        doubleClick={{ mode: "toggle", step: 2 }}
        wheel={{ step: 0.2 }}
        pinch={{ step: 5 }}
        panning={{ velocityDisabled: true }}
        centerOnInit
      >
        <TransformComponent
          wrapperStyle={{ width: "100%", height: "100%" }}
          contentStyle={{
            width: "100%",
            height: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "calc(env(safe-area-inset-top) + 56px) env(safe-area-inset-right) calc(env(safe-area-inset-bottom) + 80px) env(safe-area-inset-left)",
            boxSizing: "border-box",
          }}
        >
          <img
            src={url}
            alt={alt}
            draggable={false}
            style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", display: "block", userSelect: "none" }}
          />
        </TransformComponent>
      </TransformWrapper>
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        style={{
          position: "absolute",
          bottom: "calc(env(safe-area-inset-bottom) + 20px)",
          left: "50%",
          transform: "translateX(-50%)",
          padding: "12px 28px",
          borderRadius: 999,
          border: "1px solid rgba(255,255,255,0.25)",
          background: "rgba(0,0,0,0.6)",
          color: "#fff",
          fontSize: 15,
          fontWeight: 600,
          cursor: "pointer",
          backdropFilter: "blur(12px)",
          WebkitBackdropFilter: "blur(12px)",
          zIndex: 1,
        }}
      >Закрыть</button>
    </div>,
    document.body,
  );
}
