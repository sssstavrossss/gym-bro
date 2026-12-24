import { describe, expect, it } from "vitest";

const sources = import.meta.glob("../e2e/*.spec.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("browser specs", () => {
  it("take test from e2e/base.ts, whose taps wait for a sheet on its way in (#478)", () => {
    const specs = Object.entries(sources);
    expect(specs.length).toBeGreaterThan(100);
    expect(specs.filter(([, source]) => source.includes('from "@playwright/test"')).map(([path]) => path)).toEqual([]);
  });
});
