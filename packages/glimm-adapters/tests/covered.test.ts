import { describe, expect, it, vi } from "vitest";
import { playCoveredSweep, createCurtain } from "../src/covered.js";
import {
  resolveCommitDeadline,
  resolveCommitWindow,
  resolveLateCommitBudget,
} from "../src/timing.js";
import type { Direction, ShaderController } from "glimm";

type MockController = ShaderController & {
  setOrigin: (origin: [number, number]) => void;
  state: {
    progress: number;
    alpha: number;
    direction: Direction;
    origin: [number, number];
    bandTight: number;
  };
};

function mockController(travel?: { start: number; end: number }): MockController {
  const state = {
    progress: 0,
    alpha: 0,
    direction: "ltr" as Direction,
    origin: [0.5, 0.5] as [number, number],
    bandTight: 14,
  };
  return {
    canvas: document.createElement("canvas"),
    state,
    setPalette: () => {},
    setBandTight: (b: number) => {
      state.bandTight = b;
    },
    setDirection: (d: Direction) => {
      state.direction = d;
    },
    setOrigin: (o: [number, number]) => {
      state.origin = [o[0], o[1]];
    },
    setWaveAmount: () => {},
    setRippleAmount: () => {},
    setWaveSpeed: () => {},
    setBrightness: () => {},
    setSwellAmount: () => {},
    getProgress: () => state.progress,
    getAlpha: () => state.alpha,
    getTravel: () => ({
      direction: state.direction,
      origin: state.origin,
      curve: 0,
      span: 1,
      center: 0.5,
      start: travel?.start ?? -0.2,
      end: travel?.end ?? 1.2,
    }),
    setProgress: (p: number) => {
      state.progress = p;
    },
    setAlpha: (a: number) => {
      state.alpha = a;
    },
    destroy: () => {},
  } as unknown as MockController;
}

function stubRaf() {
  return vi
    .spyOn(window, "requestAnimationFrame")
    .mockImplementation((cb: FrameRequestCallback) => {
      setTimeout(() => cb(performance.now()), 0);
      return 1;
    });
}

describe("playCoveredSweep", () => {
  it("resolves commitTimeoutMs with a 200ms floor and Infinity support", () => {
    expect(resolveCommitWindow()).toBe(8000);
    expect(resolveCommitWindow(Number.NaN)).toBe(8000);
    expect(resolveCommitWindow(50)).toBe(200);
    expect(resolveCommitWindow(-50)).toBe(200);
    expect(resolveCommitWindow(500)).toBe(500);
    expect(resolveCommitWindow(20000)).toBe(20000);
    expect(resolveCommitWindow(Infinity)).toBe(Infinity);

    expect(resolveCommitDeadline(500)).toBe(8000);
    expect(resolveCommitDeadline(20000)).toBe(20000);
    expect(resolveCommitDeadline(Infinity)).toBe(Infinity);
    expect(resolveLateCommitBudget(500)).toBe(7500);
    expect(resolveLateCommitBudget(8000)).toBe(0);
    expect(resolveLateCommitBudget(20000)).toBe(0);
    expect(resolveLateCommitBudget(Infinity)).toBe(Infinity);
  });

  it("covers, holds for commit+paint, then reveals over the new page", async () => {
    document.body.innerHTML = `<div id="host" style="position:relative"></div>`;
    const host = document.querySelector("#host") as HTMLElement;
    const curtain = createCurtain(host);
    const ctrl = mockController();
    const order: string[] = [];

    // rAF polyfill: jsdom has no visual frames — tick asynchronously so
    // playSweep's rAF loop advances without recursing the stack.
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        order.push("raf");
        setTimeout(() => cb(performance.now()), 0);
        return 1;
      });

    const commit = vi.fn<() => Promise<void>>(async () => {
      order.push("commit");
      // The contract: the screen is opaque and the WebGL layer is hidden
      // while the route commits. Page B must not be revealed from under a
      // transparent sweep.
      expect(curtain.element.dataset.glimmCurtain).toBe("hold");
      expect(ctrl.getAlpha()).toBe(0);
    });

    const handle = playCoveredSweep(ctrl, curtain, commit, {
      sweepMs: 60,
      outroMs: 20,
      midpoint: 0.5,
    });
    // Cover phase must run before the commit.
    await handle.midpoint;
    expect(commit).toHaveBeenCalledTimes(1);
    expect(order[0]).toBe("raf"); // nextPaint ran around the commit
    expect(order).toContain("commit");

    await handle.done;
    // Reveal finished: curtain released, controller reset.
    expect(curtain.element.dataset.glimmCurtain).toBe("idle");
    expect(ctrl.getProgress()).toBe(0);
    raf.mockRestore();
    curtain.destroy();
  });

  it("drops the curtain after commitTimeoutMs when the commit is slow and skips it on reveal", async () => {
    document.body.innerHTML = `<div id="host-late" style="position:relative"></div>`;
    const host = document.querySelector("#host-late") as HTMLElement;
    const curtain = createCurtain(host);
    const ctrl = mockController();
    const raf = stubRaf();
    const states: string[] = [];
    const observer = new MutationObserver(() => {
      const state = curtain.element.dataset.glimmCurtain;
      if (state && states[states.length - 1] !== state) states.push(state);
    });
    observer.observe(curtain.element, {
      attributes: true,
      attributeFilter: ["data-glimm-curtain"],
    });

    let startCommit!: () => void;
    let resolveCommit!: () => void;
    const commitStarted = new Promise<void>((resolve) => {
      startCommit = resolve;
    });
    const commit = vi.fn<() => Promise<void>>(() => {
      startCommit();
      return new Promise<void>((resolve) => {
        resolveCommit = resolve;
      });
    });

    const handle = playCoveredSweep(ctrl, curtain, commit, { sweepMs: 20 }, 200);
    await commitStarted;
    expect(curtain.element.dataset.glimmCurtain).toBe("hold");
    expect(ctrl.getAlpha()).toBe(0);

    // commitTimeoutMs is 200ms: the curtain drops before the commit resolves.
    await new Promise((resolve) => setTimeout(resolve, 230));
    expect(curtain.element.dataset.glimmCurtain).toBe("idle");

    resolveCommit();
    await handle.done;
    await Promise.resolve();
    observer.disconnect();

    expect(states).not.toContain("reveal");
    expect(states).toEqual(["cover", "hold", "idle"]);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(curtain.element.dataset.glimmCurtain).toBe("idle");
    raf.mockRestore();
    curtain.destroy();
  });

  it("keeps the curtain up past 200ms by default", async () => {
    document.body.innerHTML = `<div id="host-late-default" style="position:relative"></div>`;
    const host = document.querySelector("#host-late-default") as HTMLElement;
    const curtain = createCurtain(host);
    const ctrl = mockController();
    const raf = stubRaf();
    let startCommit!: () => void;
    let resolveCommit!: () => void;
    const commitStarted = new Promise<void>((resolve) => {
      startCommit = resolve;
    });
    const commit = vi.fn<() => Promise<void>>(() => {
      startCommit();
      return new Promise<void>((resolve) => {
        resolveCommit = resolve;
      });
    });

    const handle = playCoveredSweep(ctrl, curtain, commit, { sweepMs: 20 });
    await commitStarted;
    await new Promise((resolve) => setTimeout(resolve, 230));
    expect(curtain.element.dataset.glimmCurtain).toBe("hold");

    resolveCommit();
    await handle.done;
    expect(curtain.element.dataset.glimmCurtain).toBe("idle");
    raf.mockRestore();
    curtain.destroy();
  });

  it("cancel hides the curtain and resets the controller", async () => {
    document.body.innerHTML = `<div id="host3" style="position:relative"></div>`;
    const host = document.querySelector("#host3") as HTMLElement;
    const curtain = createCurtain(host);
    const ctrl = mockController();
    const raf = stubRaf();
    const handle = playCoveredSweep(ctrl, curtain, async () => {}, { sweepMs: 200 });
    handle.cancel();
    await handle.done;
    expect(curtain.element.dataset.glimmCurtain).toBe("idle");
    raf.mockRestore();
    curtain.destroy();
  });
});
