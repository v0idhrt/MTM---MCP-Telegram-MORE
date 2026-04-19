import { useMemo, useEffect, useRef } from "react";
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

let highlighter: { codeToHtml: (code: string, opts: { lang: string; theme: string }) => string } | null = null;
async function getHighlighter() {
  if (highlighter) return highlighter;
  const { createHighlighter } = await import("shiki");
  highlighter = await createHighlighter({
    themes: ["github-dark", "github-light"],
    langs: ["typescript", "javascript", "tsx", "json", "bash", "python", "go", "sql", "rust"],
  });
  return highlighter;
}

export function MarkdownView({ source }: { source: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const html = useMemo(() => {
    const raw = marked.parse(source, { async: false }) as string;
    return DOMPurify.sanitize(raw, { ALLOWED_TAGS, ALLOWED_ATTR });
  }, [source]);

  useEffect(() => {
    if (!ref.current) return;
    const blocks = ref.current.querySelectorAll<HTMLPreElement>("pre > code");
    if (blocks.length === 0) return;
    let cancelled = false;
    void (async () => {
      const hl = await getHighlighter();
      if (cancelled) return;
      blocks.forEach((codeEl) => {
        const lang = (codeEl.className.match(/language-([\w-]+)/)?.[1] ?? "text").toLowerCase();
        const out = hl.codeToHtml(codeEl.textContent ?? "", { lang, theme: "github-dark" });
        const wrapper = document.createElement("div");
        wrapper.innerHTML = out;
        const next = wrapper.firstElementChild;
        if (next) codeEl.parentElement?.replaceWith(next);
      });
    })();
    return () => { cancelled = true; };
  }, [html]);

  return <div ref={ref} className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}
