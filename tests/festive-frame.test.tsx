import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, cleanup } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { FestiveFrame } from "@/components/FestiveFrame";

function at(search: string) {
  window.history.replaceState(null, "", `/${search}`);
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  at("");
});

describe("FestiveFrame", () => {
  it("renders nothing on the server (no hydration mismatch)", () => {
    at("?theme=christmas");
    expect(renderToString(<FestiveFrame />)).toBe("");
  });

  it("?theme= forces a frame: one picture, two edge strips, hidden from screen readers", () => {
    at("?theme=deepavali");
    const { container } = render(<FestiveFrame />);
    const frame = container.querySelector(".kb-festive-frame")!;
    expect(frame.getAttribute("aria-hidden")).toBe("true");
    expect(frame.getAttribute("data-theme")).toBe("deepavali");
    const strips = frame.querySelectorAll<HTMLElement>(".kb-festive-side");
    expect(strips).toHaveLength(2);
    for (const s of strips) expect(s.style.backgroundImage).toContain("/festive/deepavali.webp");
    expect(frame.textContent).toBe("");
    expect(document.documentElement.classList.contains("kb-festive-on")).toBe(true);
  });

  it("removes the page class again when it unmounts", () => {
    at("?theme=cny");
    const { unmount } = render(<FestiveFrame />);
    unmount();
    expect(document.documentElement.classList.contains("kb-festive-on")).toBe(false);
  });

  it("?theme=none shows nothing, even in the Christmas window", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-11T12:00:00+08:00"));
    at("?theme=none");
    const { container } = render(<FestiveFrame />);
    expect(container.innerHTML).toBe("");
    expect(document.documentElement.classList.contains("kb-festive-on")).toBe(false);
  });

  it("without an override, follows today's Singapore date", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-11T12:00:00+08:00"));
    const { container } = render(<FestiveFrame />);
    expect(container.querySelector("[data-theme]")?.getAttribute("data-theme")).toBe("christmas");
    cleanup();
    vi.setSystemTime(new Date("2027-06-15T12:00:00+08:00"));
    expect(render(<FestiveFrame />).container.innerHTML).toBe("");
  });

  it("an unknown ?theme= value is ignored (date decides)", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-06-15T12:00:00+08:00"));
    at("?theme=halloween");
    expect(render(<FestiveFrame />).container.innerHTML).toBe("");
  });
});

describe("festive frame CSS stays old-browser safe", () => {
  const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
  const block = css.slice(css.lastIndexOf("/*", css.indexOf("FESTIVE FRAME")));
  const rules = block.replace(/\/\*[\s\S]*?\*\//g, "");

  it("sits behind content and never takes taps", () => {
    expect(rules).toMatch(/\.kb-festive-frame \{[^}]*position:fixed/);
    expect(rules).toMatch(/\.kb-festive-frame \{[^}]*z-index:-1/);
    expect(rules).toMatch(/\.kb-festive-frame \{[^}]*pointer-events:none/);
    expect(rules).toMatch(/\.kb-festive-side \{[^}]*pointer-events:none/);
  });

  it("uses no modern CSS (Chrome 87)", () => {
    for (const modern of ["inset", "min(", "max(", "clamp(", "aspect-ratio", "var(", ":has(", "@container", "dvh", "svh"]) {
      expect(rules, modern).not.toContain(modern);
    }
  });
});
