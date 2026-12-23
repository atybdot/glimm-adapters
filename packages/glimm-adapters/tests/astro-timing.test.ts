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

import { setupGlimmAstro } from "../src/astro.js";
import { createAstroTransition } from "../src/astro-masked.js";
import { fakeGlimm } from "./support/fake-glimm.js";
import { curtainState, mountPages, pageMounted, renderPage, stubFrames } from "./support/timing.js";

type FakeTransition = {
  ready: Promise<void>;
  updateCallbackDone: Promise<void>;
  finished: Promise<void>;
  skipTransition: ReturnType<typeof vi.fn>;
};

type FakeAnimation = {
  keyframes: unknown;
  options: KeyframeAnimationOptions | undefined;
  currentTime: number;
  pause: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
};

function installViewTransition() {
  const transitions: FakeTransition[] = [];

  const startViewTransition = vi.fn<(update: () => void | Promise<void>) => FakeTransition>(
    (update) => {
      let resolveReady!: () => void;
      let rejectReady!: (error: unknown) => void;
      const ready = new Promise<void>((resolve, reject) => {
        resolveReady = resolve;
        rejectReady = reject;
      });
      let resolveFinished!: () => void;
      const finished = new Promise<void>((resolve) => {
        resolveFinished = resolve;
      });
      const updateCallbackDone = Promise.resolve().then(update);
      updateCallbackDone.then(
        () => resolveReady(),
        (error: unknown) => rejectReady(error),
      );
      const skipTransition = vi.fn<() => void>(() => {
        resolveFinished();
      });
      const transition = { ready, updateCallbackDone, finished, skipTransition };
      transitions.push(transition);
      return transition;
    },
  );

  const animations: FakeAnimation[] = [];
  const animate = vi.fn<(keyframes: unknown, options?: KeyframeAnimationOptions) => FakeAnimation>(
    (keyframes, options) => {
      const animation: FakeAnimation = {
        keyframes,
        options,
        currentTime: 0,
        pause: vi.fn<() => void>(),
        cancel: vi.fn<() => void>(),
      };
      animations.push(animation);
      return animation;
    },
  );

  const prevStart = Object.getOwnPropertyDescriptor(document, "startViewTransition");
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    writable: true,
    value: startViewTransition,
  });
  const root = document.documentElement;
  const prevAnimate = Object.getOwnPropertyDescriptor(root, "animate");
  Object.defineProperty(root, "animate", {
    configurable: true,
    writable: true,
    value: animate,
  });

  return {
    startViewTransition,
    transitions,
    animate,
    animations,
    restore() {
      if (prevStart) Object.defineProperty(document, "startViewTransition", prevStart);
      else Reflect.deleteProperty(document, "startViewTransition");
      if (prevAnimate) Object.defineProperty(root, "animate", prevAnimate);
      else Reflect.deleteProperty(root, "animate");
    },
  };
}

function maskStyle(): HTMLStyleElement | undefined {
  return [...document.head.querySelectorAll("style")].find((style) =>
    style.textContent?.includes("html[data-glimm-transition]"),
  );
}

function rootStyle(): HTMLStyleElement | undefined {
  return [...document.head.querySelectorAll("style")].find((style) =>
    style.textContent?.includes("::view-transition-old(root)"),
  );
}

describe("setupGlimmAstro navigation timing", () => {
  let frames: ReturnType<typeof stubFrames>;
  let restoreViewTransition: (() => void) | null;

  beforeEach(() => {
    fakeGlimm.reset();
    frames = stubFrames();
    restoreViewTransition = null;
    Reflect.deleteProperty(document, "startViewTransition");
  });

  afterEach(() => {
    restoreViewTransition?.();
    restoreViewTransition = null;
    frames.mockRestore();
  });

  it("cancels Astro's default root crossfade and restores the rule after a head swap", () => {
    const { canvas } = mountPages();
    const api = setupGlimmAstro({ canvas });
    const style = rootStyle();
    expect(style).toBeDefined();
    expect(style?.textContent).toContain("::view-transition-new(root)");
    expect(style?.textContent).toContain("animation: none");
    expect(style?.textContent).toContain("mix-blend-mode: normal");

    // Astro replaces every <head> child during its swap.
    style?.remove();
    document.dispatchEvent(new Event("astro:after-swap"));
    expect(rootStyle()).toBe(style);

    api.destroy();
    expect(rootStyle()).toBeUndefined();
  });

  it("runs the masked sweep over Astro's own View Transition", async () => {
    const { canvas } = mountPages();
    const vt = installViewTransition();
    restoreViewTransition = vt.restore;

    let attrsAtNavigate = false;
    let layerAtNavigate = false;
    let styleAtNavigate = false;
    let pageAtNavigate: boolean | null = null;
    let astroUpdate: (() => Promise<void>) | null = null;
    let sweepSnapshot: {
      attrs: boolean;
      skipCount: number;
      curtain: string;
      page: boolean;
    } | null = null;
    const phases: string[] = [];

    const realPlaySweep = fakeGlimm.playSweep;
    const playSweepSpy = vi.fn<
      (...args: Parameters<typeof realPlaySweep>) => ReturnType<typeof realPlaySweep>
    >((...args) => {
      sweepSnapshot = {
        attrs: document.documentElement.hasAttribute("data-glimm-transition"),
        skipCount: vt.transitions[0]?.skipTransition.mock.calls.length ?? 0,
        curtain: curtainState(),
        page: pageMounted("b"),
      };
      phases.push("sweep");
      return realPlaySweep(...args);
    });
    fakeGlimm.playSweep = playSweepSpy as typeof fakeGlimm.playSweep;

    const navigate = vi.fn<(href: string) => Promise<void>>(async (href: string) => {
      phases.push("navigate");
      expect(href).toBe("/b");
      attrsAtNavigate = document.documentElement.hasAttribute("data-glimm-transition");
      layerAtNavigate = canvas.parentElement?.hasAttribute("data-glimm-layer") ?? false;
      styleAtNavigate = maskStyle() !== undefined;
      pageAtNavigate = pageMounted("b");
      astroUpdate = async () => {
        phases.push("astro-update");
        expect(pageMounted("b")).toBe(false);
        renderPage("b");
        document.dispatchEvent(new Event("astro:after-swap"));
      };
      const transition = (
        document as Document & {
          startViewTransition: (update: () => Promise<void>) => {
            updateCallbackDone: Promise<void>;
          };
        }
      ).startViewTransition(astroUpdate);
      await transition.updateCallbackDone;
    });

    const api = setupGlimmAstro({ canvas, navigate });
    const handle = api.navigate("/b");
    expect(handle).not.toBeNull();

    await handle!.done;

    expect(navigate).toHaveBeenCalledWith("/b");
    expect(attrsAtNavigate).toBe(true);
    expect(layerAtNavigate).toBe(true);
    expect(styleAtNavigate).toBe(true);
    expect(pageAtNavigate).toBe(false);
    expect(phases.slice(0, 3)).toEqual(["navigate", "astro-update", "sweep"]);

    // Astro's navigate itself created the one real view transition, with its
    // own DOM update callback.
    expect(vt.startViewTransition).toHaveBeenCalledTimes(1);
    expect(vt.startViewTransition.mock.calls[0]?.[0]).toBe(astroUpdate);

    expect(playSweepSpy).toHaveBeenCalledTimes(1);
    expect(sweepSnapshot).not.toBeNull();
    expect(sweepSnapshot!.attrs).toBe(true);
    expect(sweepSnapshot!.skipCount).toBe(0);
    expect(sweepSnapshot!.curtain).toBe("idle");
    expect(sweepSnapshot!.page).toBe(true);

    // Outgoing root clip animation runs on the View Transition pseudo-element.
    const clipCall = vt.animate.mock.calls.find(
      ([, options]) => options?.pseudoElement === "::view-transition-old(root)",
    );
    expect(clipCall).toBeDefined();
    expect(JSON.stringify(clipCall?.[0])).toContain("clipPath");
    expect(vt.animations[0]?.pause).toHaveBeenCalled();
    expect(vt.animations[0]?.cancel).toHaveBeenCalled();

    // The held transition is skipped when the band finishes.
    expect(vt.transitions[0]?.skipTransition).toHaveBeenCalledTimes(1);

    // Masked attrs/style are gone and the curtain was never shown.
    expect(document.documentElement.hasAttribute("data-glimm-transition")).toBe(false);
    expect(canvas.parentElement?.hasAttribute("data-glimm-layer")).toBe(false);
    expect(maskStyle()).toBeUndefined();
    expect(curtainState()).toBe("idle");
    expect(pageMounted("b")).toBe(true);
    api.destroy();
  });

  it("reapplies mask rules after Astro wipes html attributes and the head", async () => {
    const { canvas } = mountPages();
    const vt = installViewTransition();
    restoreViewTransition = vt.restore;

    let attrsAtSweep = false;
    let styleAtSweep = false;
    const realPlaySweep = fakeGlimm.playSweep;
    const playSweepSpy = vi.fn<
      (...args: Parameters<typeof realPlaySweep>) => ReturnType<typeof realPlaySweep>
    >((...args) => {
      attrsAtSweep = document.documentElement.hasAttribute("data-glimm-transition");
      styleAtSweep = maskStyle() !== undefined;
      return realPlaySweep(...args);
    });
    fakeGlimm.playSweep = playSweepSpy as typeof fakeGlimm.playSweep;

    const navigate = vi.fn<() => Promise<void>>(async () => {
      const transition = (
        document as Document & {
          startViewTransition: (update: () => Promise<void>) => {
            updateCallbackDone: Promise<void>;
          };
        }
      ).startViewTransition(async () => {
        // Astro's swapRootAttributes and swapHeadElements remove both.
        for (const attr of Array.from(document.documentElement.attributes)) {
          document.documentElement.removeAttribute(attr.name);
        }
        for (const el of Array.from(document.head.children)) el.remove();
        renderPage("b");
        document.dispatchEvent(new Event("astro:after-swap"));
      });
      await transition.updateCallbackDone;
    });

    const api = setupGlimmAstro({ canvas, navigate });
    const handle = api.navigate("/b")!;
    await handle.done;

    expect(playSweepSpy).toHaveBeenCalledTimes(1);
    expect(attrsAtSweep).toBe(true);
    expect(styleAtSweep).toBe(true);
    expect(document.documentElement.hasAttribute("data-glimm-transition")).toBe(false);
    expect(maskStyle()).toBeUndefined();
    expect(pageMounted("b")).toBe(true);
    api.destroy();
  });

  it("cancels a late Astro transition and plays a plain sweep after page B paints", async () => {
    const { canvas } = mountPages();
    const vt = installViewTransition();
    restoreViewTransition = vt.restore;

    let pageAtSweep = false;
    let attrsAtSweep: boolean | null = null;
    let curtainAtSweep = "";

    const realPlaySweep = fakeGlimm.playSweep;
    const playSweepSpy = vi.fn<
      (...args: Parameters<typeof realPlaySweep>) => ReturnType<typeof realPlaySweep>
    >((...args) => {
      pageAtSweep = pageMounted("b");
      attrsAtSweep = document.documentElement.hasAttribute("data-glimm-transition");
      curtainAtSweep = curtainState();
      return realPlaySweep(...args);
    });
    fakeGlimm.playSweep = playSweepSpy as typeof fakeGlimm.playSweep;

    const navigate = vi.fn<() => Promise<void>>(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 260));
      const transition = (
        document as Document & {
          startViewTransition: (update: () => Promise<void>) => {
            updateCallbackDone: Promise<void>;
          };
        }
      ).startViewTransition(async () => {
        renderPage("b");
        document.dispatchEvent(new Event("astro:after-swap"));
      });
      await transition.updateCallbackDone;
    });

    const api = setupGlimmAstro({ canvas, navigate, commitTimeoutMs: 200 });
    const handle = api.navigate("/b");
    expect(handle).not.toBeNull();

    await handle!.done;

    expect(navigate).toHaveBeenCalledWith("/b");
    expect(vt.startViewTransition).toHaveBeenCalledTimes(1);
    expect(vt.transitions[0]?.skipTransition).toHaveBeenCalled();
    expect(playSweepSpy).toHaveBeenCalledTimes(1);
    expect(pageAtSweep).toBe(true);
    expect(attrsAtSweep).toBe(false);
    expect(curtainAtSweep).toBe("idle");
    expect(pageMounted("b")).toBe(true);
    expect(document.documentElement.hasAttribute("data-glimm-transition")).toBe(false);
    expect(maskStyle()).toBeUndefined();
    expect(curtainState()).toBe("idle");
    api.destroy();
  });

  it("keeps the masked View Transition when navigate resolves after 300 ms", async () => {
    const { canvas } = mountPages();
    const vt = installViewTransition();
    restoreViewTransition = vt.restore;

    let attrsAtSweep = false;
    const realPlaySweep = fakeGlimm.playSweep;
    const playSweepSpy = vi.fn<
      (...args: Parameters<typeof realPlaySweep>) => ReturnType<typeof realPlaySweep>
    >((...args) => {
      attrsAtSweep = document.documentElement.hasAttribute("data-glimm-transition");
      return realPlaySweep(...args);
    });
    fakeGlimm.playSweep = playSweepSpy as typeof fakeGlimm.playSweep;

    const navigate = vi.fn<() => Promise<void>>(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 300));
      const transition = (
        document as Document & {
          startViewTransition: (update: () => Promise<void>) => {
            updateCallbackDone: Promise<void>;
          };
        }
      ).startViewTransition(async () => {
        renderPage("b");
        document.dispatchEvent(new Event("astro:after-swap"));
      });
      await transition.updateCallbackDone;
    });

    const api = setupGlimmAstro({ canvas, navigate });
    const handle = api.navigate("/b");
    expect(handle).not.toBeNull();

    await handle!.done;

    expect(vt.startViewTransition).toHaveBeenCalledTimes(1);
    const clipCall = vt.animate.mock.calls.find(
      ([, options]) => options?.pseudoElement === "::view-transition-old(root)",
    );
    expect(clipCall).toBeDefined();
    expect(JSON.stringify(clipCall?.[0])).toContain("clipPath");
    expect(playSweepSpy).toHaveBeenCalledTimes(1);
    expect(attrsAtSweep).toBe(true);
    expect(pageMounted("b")).toBe(true);
    expect(document.documentElement.hasAttribute("data-glimm-transition")).toBe(false);
    expect(maskStyle()).toBeUndefined();
    api.destroy();
  });

  it("does not reapply the mask when astro:after-swap fires during the late fallback", async () => {
    const { canvas } = mountPages();
    const vt = installViewTransition();
    restoreViewTransition = vt.restore;
    let attrsDuringLate: boolean | null = null;
    let styleDuringLate: boolean | null = null;

    const navigate = vi.fn<() => Promise<void>>(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 260));
      document.dispatchEvent(new Event("astro:after-swap"));
      attrsDuringLate = document.documentElement.hasAttribute("data-glimm-transition");
      styleDuringLate = maskStyle() !== undefined;
      const transition = (
        document as Document & {
          startViewTransition: (update: () => Promise<void>) => {
            updateCallbackDone: Promise<void>;
          };
        }
      ).startViewTransition(async () => {
        renderPage("b");
      });
      await transition.updateCallbackDone;
    });

    const api = setupGlimmAstro({ canvas, navigate, commitTimeoutMs: 200 });
    try {
      const handle = api.navigate("/b")!;
      await handle.done;
      expect(attrsDuringLate).toBe(false);
      expect(styleDuringLate).toBe(false);
      expect(pageMounted("b")).toBe(true);
      expect(document.documentElement.hasAttribute("data-glimm-transition")).toBe(false);
      expect(maskStyle()).toBeUndefined();
    } finally {
      api.destroy();
    }
  });

  it("settles finished and restores startViewTransition when navigate resolves without starting one", async () => {
    const startViewTransition = vi.fn<() => never>(() => {
      throw new Error("startViewTransition should not be called");
    });
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      writable: true,
      value: startViewTransition,
    });
    const removeSpy = vi.spyOn(document, "removeEventListener");
    const bridge = createAstroTransition(async () => {});
    try {
      const transition = bridge.startTransition(async () => {
        await bridge.commit(new AbortController().signal);
      });
      await expect(transition.ready).rejects.toThrow(
        "Astro navigation did not start a view transition",
      );
      await expect(transition.finished).resolves.toBeUndefined();
      expect(document.startViewTransition).toBe(startViewTransition);
      expect(removeSpy.mock.calls.some(([type]) => type === "astro:after-swap")).toBe(true);
    } finally {
      removeSpy.mockRestore();
      bridge.dispose();
      Reflect.deleteProperty(document, "startViewTransition");
    }
  });
});
