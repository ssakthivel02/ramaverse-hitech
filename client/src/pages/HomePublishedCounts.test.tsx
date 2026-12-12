import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

vi.mock("@/components/RamaNavbar", () => ({ RamaNavbar: () => null }));
vi.mock("@/components/RamaFooter", () => ({ RamaFooter: () => null }));
vi.mock("@/components/motion/MotionPrimitives", () => ({
  FadeReveal: ({ children, className }: { children: React.ReactNode; className?: string }) => <div className={className}>{children}</div>,
  SacredGlow: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  JourneyPath: () => null,
}));
vi.mock("@/contexts/MultilingualContext", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    language: "en",
    getLanguageMeta: () => ({ code: "en" }),
  }),
  localizedPath: (_language: string, path: string) => path,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [key: string]: unknown }) => <a href={href} {...rest}>{children}</a>,
}));

import Home from "./Home";

describe("Home published counts rendered contract", () => {
  afterEach(cleanup);

  it("renders eight accessible content modules without unverified published-count badges", () => {
    const { container } = render(<Home />);
    const cards = Array.from(container.querySelectorAll(".rv-module-card"));
    expect(cards).toHaveLength(8);

    const expected = ["/kandas", "/wisdom", "/characters", "/places", "/guidance", "/stories", "/quizzes", "/audio"];
    expect(Array.from(container.querySelectorAll(".rv-module-grid a[href]")).map((node) => node.getAttribute("href"))).toEqual(expected);

    const badges = cards.map((card) => card.querySelector(":scope > div:first-child > span")?.textContent ?? null);
    expect(badges[0]).toContain("7");
    expect(badges.slice(1)).toEqual(Array(7).fill(null));
  });

  it("shows only the structural Kandas statistic, with a single-column modifier", () => {
    const { container } = render(<Home />);
    const values = Array.from(container.querySelectorAll(".rv-stat-value"));
    expect(values).toHaveLength(1);
    expect(values[0].textContent).toBe("7");
    expect(container.querySelector(".rv-stat-rail")?.classList.contains("rv-stat-rail--single")).toBe(true);
  });
});
