// Astro hands navigation to its own ClientRouter, which fetches the next page
// and then creates the View Transition itself:
//
//   const transition = document.startViewTransition(updateDOM);
//   await transition.updateCallbackDone;
//
// If the adapter wrapped `navigate(href)` in a second `startViewTransition`,
// Astro's inner call would be ignored while the outer transition is active and
// the old/new snapshots would never come from the actual swap.
//
// Instead, temporarily intercept `document.startViewTransition` while the
// masked sweep runs its update callback. Astro's call goes through the real
// API, and glimm's masked sweep drives its clip/band animation over that same
// transition.
//
// Astro's swap removes every attribute on `<html>` and replaces all `<head>`
// children, including glimm's transition stylesheet. An `astro:after-swap`
// listener puts both back before the browser captures the incoming snapshot.

import { ensureMaskedTransitionDom } from "./masked.js";

export type MaskedTransition = {
  ready: Promise<void>;
  updateCallbackDone?: Promise<void>;
  finished: Promise<void>;
  skipTransition: () => void;
};

export type StartViewTransition = (update: () => Promise<void> | void) => MaskedTransition;

type ViewTransitionLike = {
  ready?: Promise<void>;
  updateCallbackDone?: Promise<void>;
  finished?: Promise<void>;
  skipTransition?: () => void;
};

type DocWithVT = {
  startViewTransition?: (updateCallback: () => void | Promise<void>) => ViewTransitionLike;
};

export type AstroTransitionBridge = {
  commit: (signal: AbortSignal) => Promise<void>;
  startTransition: StartViewTransition;
  dispose: () => void;
};

function swallow(promise: Promise<unknown>): void {
  void promise.catch(() => {});
}

/** Used when there is no View Transition API to intercept. */
function runDirect(update: () => Promise<void> | void): MaskedTransition {
  let settleReady!: () => void;
  let failReady!: (error: unknown) => void;
  const ready = new Promise<void>((resolve, reject) => {
    settleReady = resolve;
    failReady = reject;
  });
  let settleDone!: () => void;
  let failDone!: (error: unknown) => void;
  const updateCallbackDone = new Promise<void>((resolve, reject) => {
    settleDone = resolve;
    failDone = reject;
  });
  const finished = Promise.resolve();
  swallow(ready);
  swallow(updateCallbackDone);

  const onSuccess = () => {
    settleDone();
    settleReady();
  };
  const onError = (error: unknown) => {
    failDone(error);
    failReady(error);
  };
  try {
    const result = update();
    if (result && typeof (result as Promise<void>).then === "function") {
      void (result as Promise<void>).then(onSuccess, onError);
    } else {
      onSuccess();
    }
  } catch (error) {
    onError(error);
  }

  return {
    ready,
    updateCallbackDone,
    finished,
    skipTransition: () => {},
  };
}

export function createAstroTransition(
  navigate: (signal: AbortSignal) => void | Promise<void>,
): AstroTransitionBridge {
  let activeSession: Session | null = null;

  const commit = (signal: AbortSignal): Promise<void> => {
    if (signal.aborted) return Promise.resolve();
    let result: void | Promise<void>;
    try {
      result = navigate(signal);
    } catch (error) {
      return Promise.reject(error);
    }
    const promise = Promise.resolve(result);
    activeSession?.trackNavigate(promise);
    return promise;
  };

  const startTransition: StartViewTransition = (update) => {
    activeSession?.dispose();
    activeSession = null;

    const doc = typeof document === "undefined" ? null : (document as unknown as DocWithVT);
    const startVT = doc?.startViewTransition;
    if (!doc || !startVT) return runDirect(update);

    const session = new Session(doc, startVT, update, (settled) => {
      if (activeSession === settled) activeSession = null;
    });
    activeSession = session;
    return session.start();
  };

  return {
    commit,
    startTransition,
    dispose: () => {
      activeSession?.dispose();
      activeSession = null;
    },
  };
}

class Session {
  private readonly doc: DocWithVT;
  private readonly startVT: NonNullable<DocWithVT["startViewTransition"]>;
  private readonly update: () => Promise<void> | void;
  private readonly onSettled: (session: Session) => void;

  private real: ViewTransitionLike | null = null;
  private restored = false;
  private updateSettled = false;
  private navigateSettled = false;
  private skipRequested = false;

  private realReadyState: "pending" | "ok" | "error" = "pending";
  private realReadyError: unknown = undefined;

  private readySettled = false;
  private doneSettled = false;
  private finishedSettled = false;

  private resolveReady!: () => void;
  private rejectReady!: (error: unknown) => void;
  private resolveDone!: () => void;
  private rejectDone!: (error: unknown) => void;
  private resolveFinished!: () => void;

  private readonly ready: Promise<void>;
  private readonly updateCallbackDone: Promise<void>;
  private readonly finished: Promise<void>;
  private readonly facade: MaskedTransition;

  private readonly patched: (updateCallback: () => void | Promise<void>) => ViewTransitionLike;
  private readonly onAfterSwap = () => ensureMaskedTransitionDom();

  constructor(
    doc: DocWithVT,
    startVT: NonNullable<DocWithVT["startViewTransition"]>,
    update: () => Promise<void> | void,
    onSettled: (session: Session) => void,
  ) {
    this.doc = doc;
    this.startVT = startVT;
    this.update = update;
    this.onSettled = onSettled;

    this.ready = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    this.updateCallbackDone = new Promise<void>((resolve, reject) => {
      this.resolveDone = resolve;
      this.rejectDone = reject;
    });
    this.finished = new Promise<void>((resolve) => {
      this.resolveFinished = resolve;
    });
    swallow(this.ready);
    swallow(this.updateCallbackDone);
    swallow(this.finished);

    this.patched = (updateCallback) => this.capture(updateCallback);
    if (typeof document !== "undefined") {
      document.addEventListener("astro:after-swap", this.onAfterSwap);
    }
    this.facade = {
      ready: this.ready,
      updateCallbackDone: this.updateCallbackDone,
      finished: this.finished,
      skipTransition: () => this.skip(),
    };
  }

  start(): MaskedTransition {
    this.doc.startViewTransition = this.patched;
    let result: void | Promise<void>;
    try {
      result = this.update();
    } catch (error) {
      this.onUpdateError(error);
      return this.facade;
    }
    if (result && typeof (result as Promise<void>).then === "function") {
      void (result as Promise<void>).then(
        () => this.onUpdateSuccess(),
        (error: unknown) => this.onUpdateError(error),
      );
    } else {
      this.onUpdateSuccess();
    }
    return this.facade;
  }

  private restorePatch(): void {
    if (this.restored) return;
    this.restored = true;
    if (this.doc.startViewTransition === this.patched) {
      this.doc.startViewTransition = this.startVT;
    }
  }

  private capture(updateCallback: () => void | Promise<void>): ViewTransitionLike {
    this.restorePatch();
    let transition: ViewTransitionLike;
    try {
      transition = this.startVT.call(this.doc, updateCallback);
    } catch (error) {
      if (this.skipRequested) this.settleFinished();
      this.failReady(error);
      throw error;
    }
    this.real = transition;

    if (transition.ready && typeof transition.ready.then === "function") {
      transition.ready.then(
        () => {
          this.realReadyState = "ok";
          this.realizeReady();
        },
        (error: unknown) => {
          this.realReadyState = "error";
          this.realReadyError = error;
          this.realizeReady();
        },
      );
    } else {
      this.realReadyState = "ok";
    }

    if (transition.finished && typeof transition.finished.then === "function") {
      void transition.finished.then(
        () => this.settleFinished(),
        () => this.settleFinished(),
      );
    } else {
      this.settleFinished();
    }

    if (this.skipRequested) {
      try {
        transition.skipTransition?.();
      } catch {
        // A fake or browser may not expose skipTransition.
      }
      // The late path had already skipped before Astro created the real
      // transition. Resolve finished now so nothing waits on it later.
      this.settleFinished();
    }

    if (this.updateSettled) this.realizeReady();
    return transition;
  }

  trackNavigate(promise: Promise<void>): void {
    void promise.then(
      () => this.onNavigateSettled(),
      () => this.onNavigateSettled(),
    );
  }

  private onNavigateSettled(): void {
    this.navigateSettled = true;
    if (!this.real) {
      this.restorePatch();
      if (this.updateSettled) {
        // No transition was ever created, so there is nothing left to finish.
        this.settleFinished();
        this.onSettled(this);
      }
    }
  }

  private onUpdateSuccess(): void {
    if (this.updateSettled) return;
    this.updateSettled = true;
    this.settleDone();
    if (!this.real && this.navigateSettled) {
      // Navigation finished without creating a transition: release the
      // session now instead of leaking the finished promise and listener.
      this.restorePatch();
      this.settleFinished();
      this.onSettled(this);
    }
    this.realizeReady();
    if (this.real) this.onSettled(this);
  }

  private onUpdateError(error: unknown): void {
    if (this.updateSettled) return;
    this.updateSettled = true;
    this.failDone(error);
    this.failReady(error);
    this.restorePatch();
    if (this.skipRequested || !this.real) this.settleFinished();
    this.onSettled(this);
  }

  private realizeReady(): void {
    if (!this.updateSettled || this.readySettled) return;
    if (!this.real) {
      if (this.navigateSettled && !this.skipRequested) {
        // Navigation resolved under the freeze window without ever calling
        // startViewTransition, so there is no pseudo-element to animate.
        this.failReady(new Error("Astro navigation did not start a view transition"));
      } else {
        // The masked update callback returned before Astro created its
        // transition (the missed commit window late path). Let glimm finish
        // immediately and mark the transition skipped; capture() will apply it
        // when it arrives.
        this.settleReady();
      }
      return;
    }
    if (this.realReadyState === "ok") this.settleReady();
    else if (this.realReadyState === "error") this.failReady(this.realReadyError);
  }

  private skip(): void {
    this.skipRequested = true;
    if (this.real) {
      try {
        this.real.skipTransition?.();
      } catch {
        // Ignore a skipped transition that is already gone.
      }
    } else if (this.navigateSettled && this.updateSettled) {
      this.settleFinished();
    }
  }

  dispose(): void {
    this.restorePatch();
    document.removeEventListener("astro:after-swap", this.onAfterSwap);
    if (!this.real) this.settleFinished();
    this.onSettled(this);
  }

  private settleReady(): void {
    if (this.readySettled) return;
    this.readySettled = true;
    this.resolveReady();
  }

  private failReady(error: unknown): void {
    if (this.readySettled) return;
    this.readySettled = true;
    this.rejectReady(error);
  }

  private settleDone(): void {
    if (this.doneSettled) return;
    this.doneSettled = true;
    this.resolveDone();
  }

  private failDone(error: unknown): void {
    if (this.doneSettled) return;
    this.doneSettled = true;
    this.rejectDone(error);
  }

  private settleFinished(): void {
    if (this.finishedSettled) return;
    this.finishedSettled = true;
    document.removeEventListener("astro:after-swap", this.onAfterSwap);
    this.resolveFinished();
  }
}
