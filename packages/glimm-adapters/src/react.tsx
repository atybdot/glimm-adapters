// React adapter — works with ANY React router (Next, TanStack Start/Router,
// Remix, Astro islands). Re-exports glimm 0.5.0's `glimm/react` surface and
// adds framework-neutral click-interception helpers so per-framework entries
// stay thin.

import { useEffect } from "react";
import { useGlimm } from "glimm/react";
import type { ColorString } from "glimm";
import { interceptLinks } from "./intercept.js";
import type { InterceptLinksOptions, NavigateFn } from "./intercept.js";

export {
  GlimmProvider,
  GlimmScope,
  PALETTES,
  EASINGS,
  brandPalette,
  supportsHtmlInCanvas,
  usePageEffect,
  getPageEffect,
  setPageEffect,
  useGlimm,
} from "glimm/react";

export type {
  Direction,
  EasingName,
  GlimmDefaults,
  GlimmScopeHandle,
  GlimmScopeProps,
  Palette,
  PaletteInput,
  PaletteName,
  ScopePlayHandle,
  ScopePlayOptions,
  SweepFn,
  SweepHandle,
  SweepOptions,
} from "glimm/react";

// `glimm/react` uses `ColorString` in its public prop types but does not
// re-export the alias itself; surface it here for adapter consumers.
export type { ColorString } from "glimm";

export { interceptLinks };
export type { InterceptLinksOptions, NavigateFn };

/**
 * Generic hook variant of {@link interceptLinks}. Drop it once inside
 * `<GlimmProvider>` and pass whatever navigate function your router uses.
 *
 * ```tsx
 * // TanStack Router
 * const router = useRouter()
 * useInterceptLinks((href) => router.history.push(href))
 *
 * // Next.js
 * const router = useRouter() // from next/navigation
 * useInterceptLinks((href) => router.push(href))
 *
 * // Remix / React Router
 * const navigate = useNavigate()
 * useInterceptLinks((href) => navigate(href))
 * ```
 *
 * Opt individual links out with `data-glimm-skip`.
 */
export function useInterceptLinks(navigate: NavigateFn, opts?: InterceptLinksOptions): void {
  const { sweep } = useGlimm();
  useEffect(() => {
    return interceptLinks(sweep, navigate, opts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sweep, navigate, opts?.sweep, opts?.shouldIntercept]);
}
