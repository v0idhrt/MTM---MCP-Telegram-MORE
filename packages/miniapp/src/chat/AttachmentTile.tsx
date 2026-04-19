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
  return (
    <div style={{
      display: "flex", gap: 8, alignItems: "center",
      border: `1px solid ${theme.border}`, borderRadius: 8, padding: 6,
      background: theme.bg, fontSize: 12, color: theme.text,
      position: "relative",
    }}>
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
        <button onClick={onRemove} style={{
          background: "transparent", border: "none", color: theme.textMuted, fontSize: 16, cursor: "pointer",
        }}>×</button>
      )}
    </div>
  );
}
