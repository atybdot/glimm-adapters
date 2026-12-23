// Masked sweep — vanilla port of glimm 0.5.0's View Transition reveal.
//
// The new page is already live in the DOM inside the View Transition snapshot,
// so a single band can travel across the screen while the old page is clipped
// away behind it via `::view-transition-old(root)`. That is the default SPA
// reveal when the browser supports `document.startViewTransition`.
//
// If the commit is slower than the commit window (`commitTimeoutMs`, 8s by
// default), the transition is skipped and the band waits for the commit, then
// plays once over the new content. If the View Transition API is unavailable
// or rejects, this falls back to the covered sweep.

import { playSweep, travelFrame, travelVector } from "glimm";
import type { Direction, ShaderController, SweepHandle, SweepOptions } from "glimm";
import { nextPaint, playCoveredSweep, waitForWork } from "./covered.js";
import type { CommitFn, CoveredSweepHandle, Curtain } from "./covered.js";
import { resolveCommitWindow, resolveLateCommitBudget } from "./timing.js";

/** Minimal ViewTransition surface used by the masked sweep. */
export type MaskedTransition = {
  ready: Promise<void>;
  updateCallbackDone?: Promise<void>;
  finished: Promise<void>;
  skipTransition: () => void;
};

type StartTransition = (update: () => Promise<void> | void) => MaskedTransition;

type TravelShape = {
  direction: Direction;
  origin: [number, number];
  curve: number;
  span: number;
  center: number;
  start: number;
  end: number;
};

let activeCancel: (() => void) | undefined;
let maskActive = false;
let activeStyle: HTMLStyleElement | null = null;
const INPUT = ["pointerdown", "wheel", "keydown"] as const;

const MASK_STYLE = `
  html[data-glimm-transition] { view-transition-name: root !important; }
  html[data-glimm-transition] * { view-transition-name: none !important; }
  html[data-glimm-transition] [data-glimm-layer] { view-transition-name: glimm-layer !important; }
  @keyframes glimm-snapshot-hold { from { opacity: 1 } to { opacity: 1 } }
  html[data-glimm-transition]::view-transition { pointer-events: none; }
  html[data-glimm-transition]::view-transition-group(*) {
    animation: glimm-snapshot-hold 86400s linear both;
  }
  html[data-glimm-transition]::view-transition-image-pair(*) { isolation: auto; }
  html[data-glimm-transition]::view-transition-old(*),
  html[data-glimm-transition]::view-transition-new(*) {
    animation: none; mix-blend-mode: normal; opacity: 1;
  }
  html[data-glimm-transition]::view-transition-old(root) { z-index: 2; }
  html[data-glimm-transition]::view-transition-new(root) {
    z-index: 1;
  }
  html[data-glimm-transition]::view-transition-group(glimm-layer) { z-index: 2147483647; }
  html[data-glimm-transition]::view-transition-old(glimm-layer) { display: none; }
`;

function ensureStyle(): HTMLStyleElement {
  if (!activeStyle) {
    activeStyle = document.createElement("style");
    activeStyle.textContent = MASK_STYLE;
  }
  if (!activeStyle.isConnected) document.head.append(activeStyle);
  return activeStyle;
}

/**
 * Reapply the mask rules and root attribute. Astro's ClientRouter swaps the
 * whole `<head>` and every attribute on `<html>` during its update callback,
 * which strips both while the mask sweep is still driving the transition.
 */
export function ensureMaskedTransitionDom(): void {
  if (typeof document === "undefined" || !maskActive) return;
  ensureStyle();
  document.documentElement.setAttribute("data-glimm-transition", "");
}

function retarget(press: PointerEvent): void {
  const onClick = (event: MouseEvent) => {
    stop();
    if (event.target !== document.documentElement) return;
    const target = document.elementFromPoint(press.clientX, press.clientY);
    if (!(target instanceof HTMLElement) || target === document.documentElement) return;
    event.stopImmediatePropagation();
    const focusable = target.closest(
      'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable=""], [contenteditable="true"]',
    ) as HTMLElement | null;
    focusable?.focus({ preventScroll: true });
    target.click();
  };
  const timer = setTimeout(() => stop(), 1500);
  const stop = () => {
    clearTimeout(timer);
    removeEventListener("click", onClick, true);
  };
  addEventListener("click", onClick, true);
}

function aheadOfBand(t: TravelShape, W: number, H: number, progress: number): [number, number][] {
  const css = travelVector(t.direction, t.origin, W, H);
  const f = travelFrame([css[0], -css[1]], W, H);
  const pos = t.start + (t.end - t.start) * progress;
  const half = Math.max(0.5 * t.span, 1e-3);
  const point = (axis: number, u: number): [number, number] => {
    const x = f.dir[0] * (f.axisMin + axis * f.L) + f.perp[0] * (f.crossMin + u * f.A);
    const y = f.dir[1] * (f.axisMin + axis * f.L) + f.perp[1] * (f.crossMin + u * f.A);
    return [x, H - y];
  };
  const front: [number, number][] = [];
  for (let i = 0; i <= 32; i++) {
    const u = -0.02 + (1.04 * i) / 32;
    const cc = Math.max(-1, Math.min(1, (u - t.center) / half));
    front.push(point(pos - t.curve * cc * cc, u));
  }
  const far = 3;
  return [...front, point(pos + far, 1.02), point(pos + far, -0.02)];
}

function defaultStartTransition(update: () => Promise<void> | void): MaskedTransition {
  return document.startViewTransition(update);
}

export function playMaskedSweep(
  ctrl: ShaderController,
  curtain: Curtain,
  commit: CommitFn,
  opts: SweepOptions = {},
  startTransition: StartTransition = defaultStartTransition,
  commitTimeoutMs?: number,
): CoveredSweepHandle {
  const freezeMs = resolveCommitWindow(commitTimeoutMs);
  activeCancel?.();
  const abort = new AbortController();
  const root = document.documentElement;
  const host = curtain.element.parentElement;
  let cancelled = false;
  let transition: MaskedTransition | undefined;
  let animation: SweepHandle | undefined;
  let resolveMidpoint!: () => void;
  let resolveDone!: () => void;
  const midpoint = new Promise<void>((resolve) => {
    resolveMidpoint = resolve;
  });
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });
  let commitTask: void | Promise<void> | undefined;
  const commitOnce = (signal: AbortSignal) => commitTask ?? (commitTask = commit(signal));
  const style = ensureStyle();
  let clipAnimation: Animation | undefined;
  let clipTravel = false;
  let seenPositive = false;
  const updateClip = (p: number) => {
    if (!clipAnimation) {
      const travel = ctrl.getTravel?.();
      let frames: string[];
      if (travel) {
        const shape = (k: number) =>
          `polygon(${aheadOfBand(travel, window.innerWidth, window.innerHeight, k)
            .map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`)
            .join(", ")})`;
        frames = [shape(0), shape(1)];
      } else {
        const side = {
          ltr: [0, 0, 0, 1],
          rtl: [0, 1, 0, 0],
          ttb: [1, 0, 0, 0],
          btt: [0, 0, 1, 0],
          origin: [0, 0, 0, 1],
        }[opts.direction ?? "ltr"];
        const inset = (k: number) => `inset(${side.map((on) => on * k + "%").join(" ")})`;
        frames = [inset(0), inset(100)];
      }
      try {
        clipAnimation = root.animate(
          { clipPath: frames },
          {
            duration: 1000,
            fill: "both",
            easing: "linear",
            pseudoElement: "::view-transition-old(root)",
          },
        );
        clipAnimation.pause();
      } catch {
        return;
      }
      clipTravel = !!travel;
    }
    clipAnimation.currentTime =
      (clipTravel ? Math.max(0, Math.min(1, p)) : Math.max(0, Math.min(1, -0.2 + p * 1.4))) * 1000;
  };
  const stopInput = () => {
    for (const type of INPUT) removeEventListener(type, release, true);
  };
  const cleanup = () => {
    stopInput();
    clipAnimation?.cancel();
    if (activeCancel !== cancel) return;
    activeCancel = undefined;
    maskActive = false;
    style.remove();
    if (activeStyle === style) activeStyle = null;
    root.removeAttribute("data-glimm-transition");
    host?.removeAttribute("data-glimm-layer");
  };
  let released = false;
  const release = (event: Event) => {
    if (released || cancelled) return;
    released = true;
    stopInput();
    transition?.skipTransition();
    if (
      typeof PointerEvent !== "undefined" &&
      event instanceof PointerEvent &&
      event.isPrimary &&
      event.button === 0
    ) {
      retarget(event);
    }
  };
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    abort.abort();
    animation?.cancel();
    transition?.skipTransition();
    ctrl.setAlpha(0);
    curtain.hide();
    cleanup();
    resolveMidpoint();
    resolveDone();
  };
  activeCancel = cancel;
  maskActive = true;
  if (opts.direction) ctrl.setDirection(opts.direction);
  if (opts.origin) ctrl.setOrigin?.(opts.origin);
  if (opts.bandTight !== undefined) ctrl.setBandTight(opts.bandTight);
  curtain.hide();
  ctrl.setAlpha(0);
  ctrl.setProgress(0);
  ensureMaskedTransitionDom();
  host?.setAttribute("data-glimm-layer", "");

  void (async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let late: Promise<void> | undefined;
    try {
      transition = startTransition(async () => {
        if (cancelled) return;
        const work = waitForWork(commitOnce(abort.signal), abort.signal);
        let inTime = true;
        if (freezeMs !== Infinity) {
          inTime = await Promise.race([
            work.then(() => true),
            new Promise<boolean>((resolve) => {
              timer = setTimeout(() => resolve(false), freezeMs);
            }),
          ]);
          clearTimeout(timer);
        } else {
          await work;
        }
        if (!inTime) {
          late = work;
          work.catch(() => {});
        }
      });
      void transition.updateCallbackDone?.catch(() => {});
      void transition.finished.catch(() => {});
      await transition.ready;
    } catch (error) {
      clearTimeout(timer);
      transition?.skipTransition();
      if (cancelled) return;
      cleanup();
      animation = playCoveredSweep(ctrl, curtain, commitOnce, opts, commitTimeoutMs);
      void animation.midpoint.then(resolveMidpoint);
      await animation.done;
      return;
    }
    if (cancelled) return;
    if (late) {
      transition.skipTransition();
      cleanup();
      activeCancel = cancel;
      const lateBudget = resolveLateCommitBudget(freezeMs);
      if (lateBudget === Infinity) {
        await late;
      } else {
        try {
          await Promise.race([
            late,
            new Promise<void>((resolve) => {
              timer = setTimeout(() => {
                console.warn("[glimm-adapters] content commit timed out; skipping the sweep");
                cancel();
                resolve();
              }, lateBudget);
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      }
      if (cancelled) return;
      await nextPaint(abort.signal);
      if (cancelled) return;
      animation = playSweep(ctrl, opts);
      void animation.midpoint.then(resolveMidpoint);
      await animation.done;
      if (activeCancel === cancel) activeCancel = undefined;
      return;
    }
    for (const type of INPUT) {
      addEventListener(type, release, { capture: true, passive: true });
    }
    updateClip(0);
    let finishing = false;
    void transition.finished
      .then(() => {
        if (!finishing && !cancelled && !released) cancel();
      })
      .catch(() => {});
    const maskedCtrl: ShaderController = {
      ...ctrl,
      setProgress: (p: number) => {
        if (p > 0) seenPositive = true;
        // `playSweep` resets progress to 0 after its outro. Rewinding the
        // clip there flashes the old page snapshot back before `done` lands.
        if (!(seenPositive && p === 0)) updateClip(p);
        ctrl.setProgress(p);
      },
    };
    animation = playSweep(maskedCtrl, { ...opts, onComplete: undefined });
    void animation.midpoint.then(resolveMidpoint);
    await animation.done;
    if (cancelled) return;
    updateClip(1);
    finishing = true;
    transition.skipTransition();
    await transition.finished;
    if (!cancelled) {
      cleanup();
      opts.onComplete?.();
    }
  })()
    .catch((error: unknown) => {
      console.error("[glimm-adapters] masked sweep failed:", error);
      cancel();
    })
    .finally(() => {
      resolveMidpoint();
      resolveDone();
    });

  return { midpoint, done, cancel, interrupt: cancel };
}
