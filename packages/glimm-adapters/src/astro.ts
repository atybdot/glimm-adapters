// Astro adapter for glimm.
//
// Navigation timing follows glimm 0.5.0's masked sweep: the outgoing page is
// clipped away along the moving WebGL band while the incoming page is already
// live underneath, using the View Transition API pseudo-elements Astro's
// ClientRouter creates for the page swap.
//
// Astro's `navigate` owns the transition (it fetches the next page first, then
// calls `document.startViewTransition(updateDOM)` and awaits
// `updateCallbackDone`). Wrapping `navigate` in an outer `startViewTransition`
// would make Astro skip its own swap callback, so the masked sweep temporarily
// intercepts that single call and drives glimm's clip animation over Astro's
// real transition.
//
// Fallbacks:
// - `mode: "covered"` always uses the opaque cover -> hold -> reveal curtain.
// - Without `document.startViewTransition`, reveal mode falls back to covered.
// - Multi-page navigation (no `navigate` callback) always covers.
// - A fetch slower than `commitTimeoutMs` (8 s by default) releases the late
//   transition early and plays a plain band sweep after the new page has
//   painted.
//
// Requires Astro View Transitions (`<ClientRouter />` in the layout) and
// `navigate` from `astro:transitions/client` so the swap happens without
// destroying the canvas. The canvas must survive swaps: give it
// `transition:persist`.

import type {
  ColorString,
  Direction,
  Palette,
  PaletteInput,
  PaletteName,
  ShaderController,
  SweepHandle,
  SweepOptions,
} from "glimm";
import { interceptLinks, defaultShouldIntercept } from "./intercept.js";
import type { InterceptLinksOptions } from "./intercept.js";
import { ensureCurtainHost, nextPaint, viewTransitionSettled } from "./covered.js";
import type { Curtain } from "./covered.js";
import { createAstroTransition } from "./astro-masked.js";
import type { AstroTransitionBridge } from "./astro-masked.js";
import { playMaskedSweep } from "./masked.js";
import { createCanvasSlots, setupKey } from "./setup-key.js";
import { COMMIT_TIMEOUT_MS } from "./timing.js";
import {
  createRunnerState,
  createVanillaController,
  interruptActive,
  noopSweepHandle,
  runVanillaSweep,
  shouldUseInstant,
  trackHandle,
} from "./vanilla.js";
import type { ActiveHandle, VanillaBaseSetup } from "./vanilla.js";

export { defaultShouldIntercept, interceptLinks };
export {
  brandPalette,
  createShader,
  parseColor,
  playSweep,
  travelFrame,
  travelVector,
} from "glimm";
export type {
  ColorString,
  Direction,
  InterceptLinksOptions,
  Palette,
  PaletteInput,
  PaletteName,
  ShaderController,
  SweepOptions,
};

/** Astro's `navigate` from `astro:transitions/client` — passed in by caller. */
export type AstroNavigate = (href: string) => void | Promise<void>;

export type AstroSweepSetup = VanillaBaseSetup & {
  /** From `astro:transitions/client`. Defaults to a location change (no reveal). */
  navigate?: AstroNavigate;
  /**
   * How a navigation is animated.
   *
   * `"reveal"` (default) uses glimm's masked sweep: the incoming page is
   * revealed through the View Transition snapshots behind the moving WebGL
   * band while the outgoing page is clipped away along the band front. If the
   * browser has no View Transition API, or the route misses the commit window
   * (`commitTimeoutMs`, 8 s by default), it falls back to a plain band after
   * the page swaps (or the opaque curtain when the API is absent).
   *
   * `"covered"` is the two-pass cover -> hold -> reveal: the screen is hidden
   * while the route commits, then the band sweeps the new page in. Use it when
   * the route can be slow enough that the masked snapshot should not be held.
   *
   * Multi-page navigation without a `navigate` callback always uses the covered
   * path: there is no new document to reveal in the same sweep.
   */
  mode?: "covered" | "reveal";
};

export type AstroSweepApi = {
  navigate: (href: string, options?: SweepOptions) => SweepHandle | null;
  /**
   * Run a sweep around any commit, not just navigation. In reveal mode this
   * uses glimm's plain masked sweep when the View Transition API exists (the
   * commit runs inside the transition callback), and falls back to the covered
   * curtain when it does not. In covered mode the commit runs at the hold, so
   * the reveal plays over the changed page. Falls back to running the commit at
   * once when reduced motion is on or WebGL is missing.
   */
  sweep: (
    commit: (signal: AbortSignal) => void | Promise<void>,
    options?: SweepOptions,
  ) => SweepHandle | null;
  destroy: () => void;
  controller: ShaderController | null;
};

function supportsViewTransition(): boolean {
  return (
    typeof document !== "undefined" &&
    typeof (document as Document & { startViewTransition?: unknown }).startViewTransition ===
      "function"
  );
}

/** Resolves after Astro fires `astro:after-swap` (or after `timeoutMs`). */
function afterSwap(timeoutMs = COMMIT_TIMEOUT_MS): Promise<void> {
  if (typeof document === "undefined") return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const onSwap = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      document.removeEventListener("astro:after-swap", onSwap);
      resolve();
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      document.removeEventListener("astro:after-swap", onSwap);
      resolve();
    }, timeoutMs);
    document.addEventListener("astro:after-swap", onSwap, { once: true });
  });
}

const ROOT_TRANSITION_STYLE = `
  ::view-transition-old(root),
  ::view-transition-new(root) {
    animation: none;
    mix-blend-mode: normal;
  }
`;

/** The public API plus the internal re-host step used after a swap. */
type SlotApi = AstroSweepApi & { rehost: () => void };

const slots = createCanvasSlots<SlotApi>();

// Astro runs one glimm instance per page. Track the last live one so setup on
// a replacement canvas can tear down the previous interceptor and listener.
let activeAstro: { canvas: HTMLCanvasElement; api: AstroSweepApi } | null = null;

/**
 * Wire glimm into an Astro layout (client-only):
 *
 * ```astro
 * ---
 * import { ClientRouter } from 'astro:transitions'
 * ---
 * <head><ClientRouter /></head>
 * <canvas id="glimm" transition:persist="glimm-canvas" />
 * <script>
 *   import { navigate } from 'astro:transitions/client'
 *   import { setupGlimmAstro } from 'glimm-adapters/astro'
 *   const canvas = document.querySelector('#glimm')
 *   setupGlimmAstro({ canvas, navigate })
 * </script>
 * ```
 *
 * The masked sweep installs its own `::view-transition-*` rules while a swap
 * runs, replacing Astro's default crossfade. The delegated click interceptor
 * runs in the capture phase, before Astro's own router. Opt links out with
 * `data-glimm-skip`.
 */
export function setupGlimmAstro({
  canvas,
  navigate,
  defaults = {},
  intercept = {},
  reducedMotion = "instant",
  mode = "reveal",
  commitTimeoutMs,
  onController,
  shaderFactory,
}: AstroSweepSetup): AstroSweepApi {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return { navigate: () => null, sweep: () => null, destroy: () => {}, controller: null };
  }

  // A new canvas means the old instance is stale. Tear it down before it can
  // keep intercepting clicks or re-parent a detached canvas on swap.
  if (activeAstro && activeAstro.canvas !== canvas) activeAstro.api.destroy();

  // The persisted canvas (transition:persist) keeps its setup across swaps.
  // Dedupe so we never double-bind the interceptor or double-host the canvas.
  // If setup config changed, tear down the old slot and rebuild.
  const key = setupKey({
    defaults,
    reducedMotion,
    navigate,
    extra: [mode, shaderFactory, commitTimeoutMs],
  });
  const existing = slots.get(canvas);
  if (existing) {
    if (existing.setupKey === key && canvas.isConnected) {
      existing.api.rehost();
      return existing.api;
    }
    existing.api.destroy();
  }
  const spa = typeof navigate === "function";
  const go: AstroNavigate = navigate ?? ((href) => void window.location.assign(href));

  const controller = createVanillaController(canvas, defaults, onController, shaderFactory);
  const state = createRunnerState();
  let activeBridge: AstroTransitionBridge | null = null;

  // The adapter owns the transition. Astro's default root crossfade would run
  // underneath a sweep and hide its first half, so cancel it even if the layout
  // omits `transition:animate="none"`. Astro replaces <head> on every swap, so
  // the style is re-appended from onSwap below.
  const rootStyle = document.createElement("style");
  rootStyle.dataset.glimmRoot = "";
  rootStyle.textContent = ROOT_TRANSITION_STYLE;
  const ensureRootStyle = () => {
    if (!rootStyle.isConnected) document.head.append(rootStyle);
  };
  ensureRootStyle();

  // Curtain host: fixed overlay holding the WebGL canvas + opaque curtain
  // together, mirroring glimm/react's provider host. `ensureCurtainHost`
  // reuses the same host and curtain after a swap, so an in-flight masked or
  // covered sweep stays attached to the document. The canvas also needs
  // `transition:persist` to survive the swap itself. The masked sweep uses
  // this host as its `data-glimm-layer` snapshot target.
  let curtain: Curtain | null = null;
  let restoreCanvas: (() => void) | null = null;
  const hostCanvas = () => {
    if (!controller || typeof document === "undefined") return;
    if (canvas.parentElement?.hasAttribute("data-glimm-host")) return;
    const hosted = ensureCurtainHost(canvas);
    curtain = hosted.curtain;
    restoreCanvas = hosted.restore;
  };
  hostCanvas();
  // Astro removes the runtime host on swap (only the canvas itself is
  // persisted). Re-host around the surviving canvas and restore the head style.
  const onSwap = () => {
    hostCanvas();
    ensureRootStyle();
  };
  document.addEventListener("astro:after-swap", onSwap);

  /** Covered reveal path: wait for the swap and paint before showing the new page. */
  const commitCoveredSpa = (href: string) => async (signal: AbortSignal) => {
    if (signal.aborted) return;
    // Listen before navigating: navigate() may resolve after the event.
    const swapped = afterSwap();
    await go(href);
    if (signal.aborted) return;
    await Promise.race([swapped, nextPaint(signal)]);
    // Astro's navigate() resolves at `updateCallbackDone`, not `finished`, so
    // a native crossfade can still be running. Reveal underneath it and the
    // first half of the sweep is invisible.
    if (!signal.aborted) await viewTransitionSettled();
  };

  /**
   * Masked reveal path: Astro's navigate owns the View Transition and resolves
   * after its DOM swap (`updateCallbackDone`). Do not wait for
   * `viewTransitionSettled` here: the masked sweep controls that transition
   * until the band finishes, so waiting would deadlock the band.
   */
  const commitMaskedSpa = (href: string) => async (signal: AbortSignal) => {
    if (signal.aborted) return;
    await go(href);
  };

  // MPA has no swap to wait for. Start the location change from the hold and
  // keep the curtain up; the page unloads. If navigation is blocked, the
  // covered sweep's timeout releases the curtain.
  const mpaNavigate = (href: string): void | Promise<void> => {
    const result = go(href);
    if (shouldUseInstant(reducedMotion, controller)) return result;
    return new Promise<void>(() => {});
  };

  const covered = (commit: (signal: AbortSignal) => void | Promise<void>, options?: SweepOptions) =>
    runVanillaSweep({
      state,
      controller,
      curtain,
      defaults,
      reducedMotion,
      commitTimeoutMs,
      commit,
      options,
      // Covered mode, missing View Transition API and MPA all use the opaque
      // curtain path instead of the masked snapshot path.
      forceCovered: true,
    });

  /**
   * Astro's navigate creates the View Transition itself. Hand its creation to
   * the masked sweep through a temporary document.startViewTransition patch.
   */
  const runAstroMasked = (
    commit: (signal: AbortSignal) => void | Promise<void>,
    options?: SweepOptions,
  ): SweepHandle | null => {
    if (shouldUseInstant(reducedMotion, controller) || !controller || !curtain) {
      return runVanillaSweep({
        state,
        controller,
        curtain,
        defaults,
        reducedMotion,
        commitTimeoutMs,
        commit,
        options,
        forceCovered: true,
      });
    }

    const merged: SweepOptions = { ...defaults, ...options };
    interruptActive(state);
    activeBridge?.dispose();
    activeBridge = null;

    const bridge = createAstroTransition((signal) => {
      if (signal.aborted) return;
      return commit(signal);
    });
    activeBridge = bridge;

    const onMidpoint = merged.onMidpoint;
    const maskedCommit = async (signal: AbortSignal) => {
      if (signal.aborted) return;
      await onMidpoint?.();
      if (signal.aborted) return;
      await bridge.commit(signal);
    };

    const handle = playMaskedSweep(
      controller,
      curtain,
      maskedCommit,
      { ...merged, onMidpoint: undefined },
      bridge.startTransition,
      commitTimeoutMs,
    ) as ActiveHandle;
    trackHandle(state, handle);
    void handle.done.finally(() => {
      if (activeBridge === bridge) {
        activeBridge = null;
        bridge.dispose();
      }
    });
    return handle;
  };

  const navigateSweep = (href: string, options?: SweepOptions): SweepHandle | null => {
    if (!spa) return covered(() => mpaNavigate(href), options);
    if (mode === "reveal" && supportsViewTransition()) {
      return runAstroMasked(commitMaskedSpa(href), options);
    }
    return covered(commitCoveredSpa(href), options);
  };

  const sweep = (
    commit: (signal: AbortSignal) => void | Promise<void>,
    options?: SweepOptions,
  ): SweepHandle | null =>
    runVanillaSweep({
      state,
      controller,
      curtain,
      defaults,
      reducedMotion,
      commitTimeoutMs,
      commit,
      options,
      // Plain masked sweep when reveal + View Transition API exist; covered
      // mode or no API takes the opaque fallback.
      forceCovered: mode === "covered" || !supportsViewTransition(),
    });

  const rawNavigate = (href: string): void | Promise<void> => {
    if (spa) return go(href);
    return mpaNavigate(href);
  };

  const interceptSweep = (nav: () => void | Promise<void>, options?: SweepOptions): SweepHandle => {
    let handle: SweepHandle | null;
    if (spa && mode === "reveal" && supportsViewTransition()) {
      // Intercepted links still navigate through Astro's ClientRouter, which
      // creates its own transition. Run them through the Astro masked bridge.
      handle = runAstroMasked(async (signal) => {
        if (signal.aborted) return;
        await nav();
      }, options);
    } else if (spa) {
      handle = covered(async (signal) => {
        if (signal.aborted) return;
        const swapped = afterSwap();
        await nav();
        if (signal.aborted) return;
        await Promise.race([swapped, nextPaint(signal)]);
        if (!signal.aborted) await viewTransitionSettled();
      }, options);
    } else {
      handle = covered(() => nav(), options);
    }
    return handle ?? noopSweepHandle();
  };

  const cleanup = interceptLinks(interceptSweep, rawNavigate, intercept);

  const api: SlotApi = {
    navigate: navigateSweep,
    sweep,
    destroy: () => {
      cleanup();
      interruptActive(state);
      activeBridge?.dispose();
      activeBridge = null;
      controller?.setAlpha(0);
      controller?.setProgress(0);
      controller?.destroy();
      document.removeEventListener("astro:after-swap", onSwap);
      rootStyle.remove();
      restoreCanvas?.();
      slots.delete(canvas, api);
      if (activeAstro?.api === api) activeAstro = null;
    },
    controller,
    rehost: () => {
      hostCanvas();
      ensureRootStyle();
    },
  };
  slots.set(canvas, { api, setupKey: key });
  activeAstro = { canvas, api };
  return api;
}
