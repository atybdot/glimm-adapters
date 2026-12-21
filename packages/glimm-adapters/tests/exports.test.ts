import { describe, expect, it } from "vitest";
import {
  PALETTES,
  brandPalette,
  createCurtain,
  createShader,
  parseColor,
  playCoveredSweep,
  playSweep,
  resolvePalette,
  setupGlimmVanilla,
  travelFrame,
  travelVector,
  viewTransitionSettled,
} from "../src/index.js";
import * as reactAdapter from "../src/react.js";
import * as tanstackAdapter from "../src/tanstack.js";
import * as svelteAdapter from "../src/svelte.js";
import * as vueAdapter from "../src/vue.js";

describe("adapter exports (glimm 0.5.0)", () => {
  it("re-exports the core, react, tanstack, svelte, and vue surfaces", () => {
    for (const fn of [
      brandPalette,
      parseColor,
      travelVector,
      travelFrame,
      createShader,
      playSweep,
      resolvePalette,
      createCurtain,
      playCoveredSweep,
      viewTransitionSettled,
      setupGlimmVanilla,
    ]) {
      expect(fn).toBeTypeOf("function");
    }
    expect(PALETTES.spectrum).toBeDefined();
    expect(brandPalette("#0088FF")).not.toBeNull();
    expect(travelVector("ltr")).toEqual([1, 0]);

    for (const adapter of [reactAdapter, tanstackAdapter]) {
      expect(adapter.GlimmProvider).toBeTypeOf("function");
      expect(adapter.GlimmScope).toBeTruthy();
      expect(adapter.brandPalette).toBeTypeOf("function");
      expect(adapter.useGlimm).toBeTypeOf("function");
    }
    expect(reactAdapter.useInterceptLinks).toBeTypeOf("function");
    expect(tanstackAdapter.TransitionLink).toBeTruthy();
    expect(tanstackAdapter.useTransitionRouter).toBeTypeOf("function");

    for (const adapter of [svelteAdapter, vueAdapter]) {
      expect(adapter.interceptLinks).toBeTypeOf("function");
      expect(adapter.brandPalette).toBeTypeOf("function");
      expect(adapter.travelVector).toBeTypeOf("function");
    }
  });
});
