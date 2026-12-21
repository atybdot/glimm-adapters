import { vi } from "vitest";
import type { ShaderController, SweepHandle, SweepOptions } from "glimm";
import { createMockController } from "./timing.js";

type FakeController = ShaderController;

/**
 * A deterministic stand-in for glimm's engine.
 *
 * `playSweep` walks a few progress steps, fires `onMidpoint` once progress
 * reaches the configured midpoint, awaits it, then calls `onComplete` and
 * resolves `done`. The real engine also waits for `onMidpoint` before the
 * outro; a fake that resolves early would let the reveal start before the
 * commit and the tests would pass against a broken adapter.
 */
function createPlaySweep() {
  return vi.fn<(ctrl: FakeController, opts?: SweepOptions) => SweepHandle>(
    (ctrl: FakeController, opts: SweepOptions = {}): SweepHandle => {
      let cancelled = false;
      const steps = [0.25, 0.56, 0.8, 1];
      const midpoint = opts.midpoint ?? 0.56;
      let midpointFired = false;
      const task = (async () => {
        for (const progress of steps) {
          if (cancelled) return;
          ctrl.setProgress(progress);
          await Promise.resolve();
          if (cancelled) return;
          if (!midpointFired && progress >= midpoint) {
            midpointFired = true;
            await opts.onMidpoint?.();
            if (cancelled) return;
          }
        }
        if (!midpointFired && !cancelled) {
          midpointFired = true;
          await opts.onMidpoint?.();
          if (cancelled) return;
        }
        if (cancelled) return;
        opts.onComplete?.();
      })();
      return {
        midpoint: task.then(() => undefined),
        done: task,
        cancel: () => {
          cancelled = true;
        },
      };
    },
  );
}

export const fakeGlimm = {
  controller: createMockController() as FakeController,
  playSweep: createPlaySweep(),
  reset() {
    this.controller = createMockController();
    this.playSweep = createPlaySweep();
  },
};
