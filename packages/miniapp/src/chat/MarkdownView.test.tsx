import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { MarkdownView } from "./MarkdownView";

describe("MarkdownView", () => {
  it("renders bold/italic/code", () => {
    const r = render(<MarkdownView source="**hi** *yo* `x`" />);
    expect(r.container.innerHTML).toContain("<strong>hi</strong>");
    expect(r.container.innerHTML).toContain("<em>yo</em>");
    expect(r.container.innerHTML).toContain("<code>x</code>");
  });

  it("strips script tags", () => {
    const r = render(<MarkdownView source={`<script>alert(1)</script>safe`} />);
    expect(r.container.innerHTML).not.toContain("<script>");
    expect(r.container.textContent).toContain("safe");
  });

  it("blocks external image src", () => {
    const r = render(<MarkdownView source={"![x](https://evil.example/x.png)"} />);
    const img = r.container.querySelector("img");
    expect(img).toBeNull();
  });

  it("allows internal /api/files/<id> images", () => {
    const r = render(<MarkdownView source={"![x](/api/files/abc)"} />);
    expect(r.container.querySelector("img")).not.toBeNull();
  });

  it("renders GFM tables", () => {
    const r = render(<MarkdownView source={"| a | b |\n|---|---|\n| 1 | 2 |"} />);
    expect(r.container.querySelector("table")).not.toBeNull();
  });
});
