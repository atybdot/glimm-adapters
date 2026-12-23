import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("glimm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("glimm")>();
  const { fakeGlimm } = await import("./support/fake-glimm.js");
  return {
    ...actual,
    createShader: () => fakeGlimm.controller,
    playSweep: ((ctrl, options) => fakeGlimm.playSweep(ctrl, options)) as typeof actual.playSweep,
  };
});

import type { ShaderController, SweepHandle, SweepOptions } from "glimm";
import { setupGlimmVanilla } from "../src/vanilla.js";
import { fakeGlimm } from "./support/fake-glimm.js";
import { curtainState, mountPages, pageMounted, renderPage, stubFrames } from "./support/timing.js";

type FakeTransition = {
  ready: Promise<void>;
  updateCallbackDone: Promise<void>;
  finished: Promise<void>;
  skipTransition: ReturnType<typeof vi.fn>;
};

type FakeViewTransition = {
  startViewTransition: ReturnType<typeof vi.fn>;
  readonly inUpdate: boolean;
  readonly skipCount: number;
  restore: () => void;
};

type FakeClipAnimation = {
  currentTime: number | null;
  pause: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
};

function installFakeViewTransition(): FakeViewTransition {
  const hadOwn = Object.prototype.hasOwnProperty.call(document, "startViewTransition");
  const original = document.startViewTransition;
  let inUpdate = false;
  let skipCount = 0;
  const startViewTransition = vi.fn<(update: () => Promise<void> | void) => FakeTransition>(
    (update) => {
      let resolveReady!: () => void;
      let rejectReady!: (error: unknown) => void;
      let resolveUpdateDone!: () => void;
      let rejectUpdateDone!: (error: unknown) => void;
      let resolveFinished!: () => void;
      let rejectFinished!: (error: unknown) => void;
      const ready = new Promise<void>((resolve, reject) => {
        resolveReady = resolve;
        rejectReady = reject;
      });
      const updateCallbackDone = new Promise<void>((resolve, reject) => {
        resolveUpdateDone = resolve;
        rejectUpdateDone = reject;
      });
      const finished = new Promise<void>((resolve, reject) => {
        resolveFinished = resolve;
        rejectFinished = reject;
      });
      const transition = {
        ready,
        updateCallbackDone,
        finished,
        skipTransition: vi.fn<() => void>(() => {
          skipCount += 1;
          resolveFinished();
        }),
      };
      inUpdate = true;
      Promise.resolve()
        .then(() => update())
        .then(
          () => {
            inUpdate = false;
            resolveUpdateDone();
            resolveReady();
          },
          (error: unknown) => {
            inUpdate = false;
            rejectUpdateDone(error);
            rejectReady(error);
            rejectFinished(error);
          },
        );
      return transition;
    },
  );
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    writable: true,
    value: startViewTransition,
  });
  return {
    startViewTransition,
    get inUpdate() {
      return inUpdate;
    },
    get skipCount() {
      return skipCount;
    },
    restore() {
      if (hadOwn) {
        Object.defineProperty(document, "startViewTransition", {
          configurable: true,
          writable: true,
          value: original,
        });
      } else {
        delete (document as unknown as Record<string, unknown>).startViewTransition;
      }
    },
  };
}

function stubClipAnimation() {
  const original = (document.documentElement as unknown as Record<string, unknown>).animate;
  const times: number[] = [];
  let currentTime: number | null = 0;
  const animation = {
    get currentTime() {
      return currentTime;
    },
    set currentTime(value: number | null) {
      currentTime = value;
      times.push(Number(value));
    },
    pause: vi.fn<() => void>(),
    cancel: vi.fn<() => void>(),
  };
  const animate = vi.fn<
    (
      _keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      _options?: number | KeyframeAnimationOptions,
    ) => FakeClipAnimation
  >(
    (
      _keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      _options?: number | KeyframeAnimationOptions,
    ) => animation,
  );
  Object.defineProperty(document.documentElement, "animate", {
    configurable: true,
    writable: true,
    value: animate,
  });
  return {
    animate,
    times,
    restore() {
      if (original === undefined) {
        delete (document.documentElement as unknown as Record<string, unknown>).animate;
      } else {
        Object.defineProperty(document.documentElement, "animate", {
          configurable: true,
          writable: true,
          value: original,
        });
      }
    },
  };
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("setupGlimmVanilla navigation timing", () => {
  let frames: ReturnType<typeof stubFrames>;

  beforeEach(() => {
    fakeGlimm.reset();
    frames = stubFrames();
  });

  afterEach(() => {
    frames.mockRestore();
  });

  it("falls back to a covered sweep when View Transitions are unavailable", async () => {
    const { canvas } = mountPages();
    let curtainAtCommit = "";
    const navigate = vi.fn<() => Promise<void>>(async () => {
      curtainAtCommit = curtainState();
      expect(pageMounted("b")).toBe(false);
      renderPage("b");
    });

    const api = setupGlimmVanilla({ canvas, navigate });
    const handle = api.navigate("/b");
    expect(handle).not.toBeNull();

    await handle!.done;

    expect(navigate).toHaveBeenCalledWith("/b");
    expect(curtainAtCommit).toBe("hold");
    expect(fakeGlimm.playSweep).toHaveBeenCalledTimes(2);
    expect(pageMounted("b")).toBe(true);
    expect(curtainState()).toBe("idle");
    api.destroy();
  });

  it("commits inside the View Transition update callback and clips the old page while the band sweeps once", async () => {
    const vt = installFakeViewTransition();
    const clip = stubClipAnimation();
    const { canvas } = mountPages();
    let committedInsideUpdate = false;
    const progressValues: number[] = [];
    const setProgress = fakeGlimm.controller.setProgress;
    vi.spyOn(fakeGlimm.controller, "setProgress").mockImplementation((value: number) => {
      progressValues.push(value);
      setProgress(value);
    });
    const navigate = vi.fn<() => Promise<void>>(async () => {
      committedInsideUpdate = vt.inUpdate;
      expect(pageMounted("b")).toBe(false);
      renderPage("b");
    });

    const api = setupGlimmVanilla({ canvas, navigate });
    try {
      const handle = api.navigate("/b");
      expect(handle).not.toBeNull();
      expect(document.documentElement.hasAttribute("data-glimm-transition")).toBe(true);
      expect(canvas.parentElement?.hasAttribute("data-glimm-layer")).toBe(true);
      expect(
        Array.from(document.querySelectorAll("style")).some((style) =>
          style.textContent?.includes("glimm-snapshot-hold"),
        ),
      ).toBe(true);

      await handle!.done;

      expect(navigate).toHaveBeenCalledWith("/b");
      expect(committedInsideUpdate).toBe(true);
      expect(pageMounted("b")).toBe(true);
      // One band sweep, not a cover + reveal pair.
      expect(fakeGlimm.playSweep).toHaveBeenCalledTimes(1);
      expect(fakeGlimm.playSweep.mock.calls[0]![1]?.onMidpoint).toBeUndefined();
      expect(progressValues.some((value) => value > 0 && value < 1)).toBe(true);
      expect(progressValues.at(-1)).toBe(1);

      // The old page is clipped behind the moving band.
      expect(clip.animate).toHaveBeenCalledTimes(1);
      const [keyframes, options] = clip.animate.mock.calls[0]!;
      expect((options as KeyframeAnimationOptions).pseudoElement).toBe(
        "::view-transition-old(root)",
      );
      expect(Array.isArray((keyframes as Keyframe).clipPath)).toBe(true);
      expect(clip.times[0]).toBe(0);
      expect(clip.times.some((time) => time > 0 && time < 1000)).toBe(true);
      expect(clip.times.at(-1)).toBe(1000);
      expect(vt.skipCount).toBeGreaterThanOrEqual(1);

      // Cleanup removes the transition attributes and injected style.
      expect(document.documentElement.hasAttribute("data-glimm-transition")).toBe(false);
      expect(canvas.parentElement?.hasAttribute("data-glimm-layer")).toBe(false);
      expect(
        Array.from(document.querySelectorAll("style")).some((style) =>
          style.textContent?.includes("glimm-snapshot-hold"),
        ),
      ).toBe(false);
      expect(curtainState()).toBe("idle");
    } finally {
      api.destroy();
      vt.restore();
      clip.restore();
    }
  });

  it("keeps the masked reveal when the commit takes 300 ms by default", async () => {
    const vt = installFakeViewTransition();
    const clip = stubClipAnimation();
    const { canvas } = mountPages();
    let attrsAtSweep = false;
    const originalPlaySweep = fakeGlimm.playSweep;
    const playSweep = vi.fn<(ctrl: ShaderController, opts?: SweepOptions) => SweepHandle>(
      (ctrl, opts) => {
        attrsAtSweep = document.documentElement.hasAttribute("data-glimm-transition");
        return originalPlaySweep(ctrl, opts);
      },
    );
    fakeGlimm.playSweep = playSweep as typeof fakeGlimm.playSweep;

    const navigate = vi.fn<() => Promise<void>>(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 300));
      renderPage("b");
    });
    const api = setupGlimmVanilla({ canvas, navigate });
    try {
      const handle = api.navigate("/b")!;
      await handle.done;

      expect(fakeGlimm.playSweep).toHaveBeenCalledTimes(1);
      expect(clip.animate).toHaveBeenCalledTimes(1);
      expect((clip.animate.mock.calls[0]![1] as KeyframeAnimationOptions).pseudoElement).toBe(
        "::view-transition-old(root)",
      );
      expect(attrsAtSweep).toBe(true);
      expect(pageMounted("b")).toBe(true);
      expect(vt.skipCount).toBeGreaterThanOrEqual(1);
      expect(curtainState()).toBe("idle");
    } finally {
      fakeGlimm.playSweep = originalPlaySweep;
      api.destroy();
      vt.restore();
      clip.restore();
    }
  });

  it("clamps commitTimeoutMs below 200 ms", async () => {
    const vt = installFakeViewTransition();
    const clip = stubClipAnimation();
    const { canvas } = mountPages();
    const navigate = vi.fn<() => Promise<void>>(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 100));
      renderPage("b");
    });
    const api = setupGlimmVanilla({ canvas, navigate, commitTimeoutMs: 50 });
    try {
      const handle = api.navigate("/b")!;
      await handle.done;

      expect(fakeGlimm.playSweep).toHaveBeenCalledTimes(1);
      expect(clip.animate).toHaveBeenCalledTimes(1);
      expect(pageMounted("b")).toBe(true);
      expect(curtainState()).toBe("idle");
    } finally {
      api.destroy();
      vt.restore();
      clip.restore();
    }
  });

  it("rebuilds the instance when commitTimeoutMs changes to or from Infinity", () => {
    const { canvas } = mountPages();
    const navigate = async () => {};
    const first = setupGlimmVanilla({ canvas, navigate, commitTimeoutMs: 200 });
    expect(setupGlimmVanilla({ canvas, navigate, commitTimeoutMs: 200 })).toBe(first);

    const infinite = setupGlimmVanilla({ canvas, navigate, commitTimeoutMs: Infinity });
    expect(infinite).not.toBe(first);

    const omitted = setupGlimmVanilla({ canvas, navigate });
    expect(omitted).not.toBe(infinite);
    omitted.destroy();
  });

  it("accepts Infinity to disable the commit timeout", async () => {
    const vt = installFakeViewTransition();
    const clip = stubClipAnimation();
    const { canvas } = mountPages();
    const navigate = vi.fn<() => Promise<void>>(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 300));
      renderPage("b");
    });
    const api = setupGlimmVanilla({ canvas, navigate, commitTimeoutMs: Infinity });
    try {
      const handle = api.navigate("/b")!;
      await handle.done;

      expect(fakeGlimm.playSweep).toHaveBeenCalledTimes(1);
      expect(clip.animate).toHaveBeenCalledTimes(1);
      expect(pageMounted("b")).toBe(true);
      expect(curtainState()).toBe("idle");
    } finally {
      api.destroy();
      vt.restore();
      clip.restore();
    }
  });

  it("gives a hung navigation the 8-second floor before cancelling the sweep", async () => {
    vi.useFakeTimers();
    const vt = installFakeViewTransition();
    const clip = stubClipAnimation();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { canvas } = mountPages();
    const navigate = vi.fn<() => Promise<void>>(() => new Promise<void>(() => {}));
    const api = setupGlimmVanilla({ canvas, navigate, commitTimeoutMs: 500 });
    try {
      const handle = api.navigate("/b")!;

      await vi.advanceTimersByTimeAsync(500);
      expect(document.documentElement.hasAttribute("data-glimm-transition")).toBe(false);
      expect(fakeGlimm.playSweep).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(7500);
      expect(warn).toHaveBeenCalledWith(
        "[glimm-adapters] content commit timed out; skipping the sweep",
      );
      expect(fakeGlimm.playSweep).not.toHaveBeenCalled();
      await handle.done;
    } finally {
      api.destroy();
      vt.restore();
      clip.restore();
      warn.mockRestore();
      vi.useRealTimers();
    }
  });

  it("does not rewind the clip when playSweep resets progress to 0 after finishing", async () => {
    const vt = installFakeViewTransition();
    const clip = stubClipAnimation();
    const { canvas } = mountPages();
    const originalPlaySweep = fakeGlimm.playSweep;
    let cancelled = false;
    const playSweep = vi.fn<(ctrl: ShaderController, opts?: SweepOptions) => SweepHandle>(
      (ctrl, opts = {}) => {
        const task = (async () => {
          for (const progress of [0.25, 0.56, 0.8, 1]) {
            if (cancelled) return;
            ctrl.setProgress(progress);
            await Promise.resolve();
            if (cancelled) return;
            if (progress === 0.56) {
              await opts.onMidpoint?.();
              if (cancelled) return;
            }
          }
          if (cancelled) return;
          // What glimm's real playSweep does after its outro.
          ctrl.setProgress(0);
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
    fakeGlimm.playSweep = playSweep as typeof fakeGlimm.playSweep;

    const api = setupGlimmVanilla({ canvas, navigate: async () => {} });
    try {
      const handle = api.navigate("/b")!;
      await handle.done;
      const reachedEnd = clip.times.indexOf(1000);
      expect(reachedEnd).toBeGreaterThanOrEqual(0);
      expect(clip.times.slice(reachedEnd + 1)).not.toContain(0);
    } finally {
      fakeGlimm.playSweep = originalPlaySweep;
      api.destroy();
      vt.restore();
      clip.restore();
    }
  });

  it("skips the View Transition for a slow commit and plays the band once over the new content", async () => {
    const vt = installFakeViewTransition();
    const clip = stubClipAnimation();
    const { canvas } = mountPages();
    const commitGate = deferred();
    const events: string[] = [];
    const navigate = vi.fn<() => Promise<void>>(() => {
      events.push("commit");
      renderPage("b");
      return commitGate.promise;
    });
    const setProgress = fakeGlimm.controller.setProgress;
    vi.spyOn(fakeGlimm.controller, "setProgress").mockImplementation((value: number) => {
      if (value > 0 && !events.includes("band")) events.push("band");
      setProgress(value);
    });

    const api = setupGlimmVanilla({ canvas, navigate, commitTimeoutMs: 200 });
    try {
      const handle = api.navigate("/b")!;
      // Wait past the configured 200ms window while the commit is still pending.
      await new Promise((resolve) => setTimeout(resolve, 230));

      expect(vt.startViewTransition).toHaveBeenCalledTimes(1);
      expect(vt.skipCount).toBeGreaterThanOrEqual(1);
      expect(document.documentElement.hasAttribute("data-glimm-transition")).toBe(false);
      expect(fakeGlimm.playSweep).not.toHaveBeenCalled();
      expect(pageMounted("b")).toBe(true);
      expect(curtainState()).toBe("idle");

      commitGate.resolve();
      await handle.done;

      expect(fakeGlimm.playSweep).toHaveBeenCalledTimes(1);
      expect(clip.animate).not.toHaveBeenCalled();
      expect(events).toEqual(["commit", "band"]);
      expect(curtainState()).toBe("idle");
      expect(document.documentElement.hasAttribute("data-glimm-transition")).toBe(false);
    } finally {
      api.destroy();
      vt.restore();
      clip.restore();
    }
  });

  it("falls back to the covered sweep when starting a View Transition throws", async () => {
    const hadOwn = Object.prototype.hasOwnProperty.call(document, "startViewTransition");
    const original = document.startViewTransition;
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      writable: true,
      value: vi.fn<() => never>(() => {
        throw new Error("view transition unavailable");
      }),
    });
    const { canvas } = mountPages();
    const navigate = vi.fn<() => Promise<void>>(async () => {
      renderPage("b");
    });
    const api = setupGlimmVanilla({ canvas, navigate });
    try {
      const handle = api.navigate("/b")!;
      await handle.done;
      expect(fakeGlimm.playSweep).toHaveBeenCalledTimes(2);
      expect(pageMounted("b")).toBe(true);
      expect(curtainState()).toBe("idle");
      expect(document.documentElement.hasAttribute("data-glimm-transition")).toBe(false);
    } finally {
      api.destroy();
      if (hadOwn) {
        Object.defineProperty(document, "startViewTransition", {
          configurable: true,
          writable: true,
          value: original,
        });
      } else {
        delete (document as unknown as Record<string, unknown>).startViewTransition;
      }
    }
  });
});
