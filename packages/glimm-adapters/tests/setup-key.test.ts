import { describe, expect, it } from "vitest";
import { setupKey } from "../src/setup-key.js";

describe("setupKey", () => {
  it("distinguishes non-finite numbers from omitted values", () => {
    const navigate = () => {};
    const base = { defaults: {}, reducedMotion: "instant", navigate };
    const omitted = setupKey({ ...base, extra: ["reveal", undefined, undefined] });
    const infinite = setupKey({ ...base, extra: ["reveal", undefined, Infinity] });
    const negativeInfinite = setupKey({
      ...base,
      extra: ["reveal", undefined, -Infinity],
    });
    const nan = setupKey({ ...base, extra: ["reveal", undefined, Number.NaN] });

    expect(infinite).not.toBe(omitted);
    expect(negativeInfinite).not.toBe(omitted);
    expect(nan).not.toBe(omitted);
    expect(new Set([infinite, negativeInfinite, nan]).size).toBe(3);
  });
});
