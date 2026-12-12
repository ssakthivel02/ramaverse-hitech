import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const home = fs.readFileSync(path.resolve(import.meta.dirname, "Home.tsx"), "utf8");
const css = fs.readFileSync(path.resolve(import.meta.dirname, "../index.css"), "utf8");

describe("Home public-content inventory integrity", () => {
  it("does not present unpublished inventory counts as published totals", () => {
    const moduleInventory = home.split("\n").filter((line) =>
      line.includes("count:") && line.includes("tone:"),
    );
    expect(moduleInventory).toHaveLength(1);
    expect(moduleInventory[0]).toContain("navKandas");
    expect(home).not.toContain('["108", t("statsWisdom")]');
    expect(home).not.toContain('["51", t("statsCharacters")]');
    expect(home).not.toContain('["25", t("statsPlaces")]');
  });

  it("retains the structural seven-Kanda count", () => {
    expect(home).toContain('["7", t("statsKandas")]');
    expect(home).toContain('7 · ');
  });

  it("preserves all eight homepage content routes", () => {
    for (const route of [
      "/kandas", "/wisdom", "/characters", "/places",
      "/guidance", "/stories", "/quizzes", "/audio",
    ]) {
      expect(home).toContain('href: "' + route + '"');
    }
  });

  it("does not render blank badges for modules without approved totals", () => {
    expect(home).toContain("{m.count && <span");
  });

  it("keeps the single structural statistic in one column", () => {
    expect(home).toContain('className="rv-stat-rail rv-stat-rail--single"');
    expect(css).toContain(
      ".rv-stat-rail.rv-stat-rail--single { grid-template-columns: minmax(0,1fr); max-width: 16rem; }",
    );
  });
});
