import { useMemo } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";

const ALLOWED_TAGS = [
  "a","p","ul","ol","li","code","pre","blockquote",
  "h1","h2","h3","h4","h5","h6","table","thead","tbody","tr","td","th",
  "img","hr","br","em","strong","del","input","span","div",
];
const ALLOWED_ATTR = ["href","src","alt","title","class","colspan","rowspan","type","disabled","checked"];

marked.setOptions({ gfm: true, breaks: true });

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    const href = node.getAttribute("href") ?? "";
    if (!/^https?:\/\//i.test(href)) {
      node.removeAttribute("href");
    } else {
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer");
    }
  }
  if (node.tagName === "IMG") {
    const src = node.getAttribute("src") ?? "";
    const ok = src.startsWith("/api/files/");
    if (!ok) (node as Element).remove();
  }
  if (node.tagName === "INPUT") {
    if (node.getAttribute("type") !== "checkbox") (node as Element).remove();
    else node.setAttribute("disabled", "true");
  }
});

export function MarkdownView({ source }: { source: string }) {
  const html = useMemo(() => {
    const raw = marked.parse(source, { async: false }) as string;
    return DOMPurify.sanitize(raw, { ALLOWED_TAGS, ALLOWED_ATTR });
  }, [source]);
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}
