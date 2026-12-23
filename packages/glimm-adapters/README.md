# glimm-adapters

Router adapters for glimm's WebGL sweep page transitions. One engine, seven entry points.

glimm owns the WebGL: shaders, palettes, easings, the sweep. glimm-adapters reuses that engine as-is and adds the router wiring glimm does not ship. It re-exports the glimm core and React provider, so every glimm prop and sweep option works as documented at https://glimm.dev#props.

## Why this exists

glimm ships a vanilla core, a React provider that works with any React router, and a Next-only helper set. TanStack Router, SvelteKit, Vue Router, Nuxt and Astro have no official adapter. This package fills that gap with one thin adapter per router. No engine fork, no copied shaders.

## Install

```bash
npm install glimm-adapters
```

That is all. glimm installs automatically as a dependency of glimm-adapters. Do not install it separately. Then add only the peer your app needs, like react, @tanstack/react-router, svelte, vue with vue-router, or astro.

## Entry points

| Import                  | Use for                                                                                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| glimm-adapters          | glimm core (including brandPalette, parseColor, travelVector, travelFrame), interceptLinks, playCoveredSweep, createCurtain |
| glimm-adapters/react    | GlimmProvider, useGlimm, useInterceptLinks, GlimmScope, supportsHtmlInCanvas, usePageEffect for any React router            |
| glimm-adapters/tanstack | TransitionLink, useTransitionRouter, InterceptLinks, GlimmScope, supportsHtmlInCanvas, usePageEffect for TanStack Router    |
| glimm-adapters/svelte   | setupGlimm for SvelteKit                                                                                                    |
| glimm-adapters/vue      | setupGlimmVue for Vue Router and Nuxt                                                                                       |
| glimm-adapters/astro    | setupGlimmAstro for Astro                                                                                                   |
| glimm-adapters/vanilla  | setupGlimmVanilla for any router, or plain multi-page navigation                                                            |

## How it works

Each adapter intercepts same-origin link clicks and plays a sweep. React and TanStack delegate to glimm's provider, which uses View Transitions to keep the outgoing view and reveal the incoming one behind the band. Vanilla, Svelte, Vue and Astro default to the same masked reveal: the outgoing page snapshot is clipped at the moving band front (`::view-transition-old(root)`), and the incoming page is revealed behind the band as it moves. The band does not freeze at a midpoint.

On the DOM adapters, a commit gets up to 8 seconds to finish inside the browser snapshot by default. Set `commitTimeoutMs` to change the window: values below 200 ms clamp to 200 ms, and `Infinity` waits indefinitely. A route that misses the window lets the snapshot go, so the old page stays live and interactive while it loads. The band sweeps the new view if it settles in time. A hung navigation is abandoned after the longer of 8 seconds and `commitTimeoutMs`; the router call keeps running. With `Infinity`, the adapter waits until the navigation settles. Where View Transitions are unavailable, reveal mode falls back to opaque cover, hold and reveal. A press, scroll or key during a sweep ends the snapshot or curtain early and the press reaches what was under the pointer.

Pass `mode: "covered"` to force the opaque path: cover → hold → reveal. The screen stays hidden while the router commits, then the band sweeps the new page in. A slow route releases the curtain after `commitTimeoutMs` (8 seconds by default, minimum 200 ms, `Infinity` to wait indefinitely) so the old page stays live. The band sweeps the new view if it arrives before the hung-navigation cap. Multi-page vanilla navigation without `navigate` always uses it.

Links that skip the sweep navigate instantly. That covers modifier clicks, right clicks, external URLs, same-page hashes, download links, target blank, and anything marked with `data-glimm-skip`.

No WebGL falls back to plain navigation. Server renders no-op. Reduced motion defaults to instant navigation unless you pass the sweep variant.

## Use

TanStack Router.

```tsx
import { GlimmProvider, InterceptLinks } from "glimm-adapters/tanstack";

export function Root() {
  return (
    <GlimmProvider palette="prism">
      <InterceptLinks />
      <Outlet />
    </GlimmProvider>
  );
}
```

```tsx
import { TransitionLink, useTransitionRouter } from "glimm-adapters/tanstack";

<TransitionLink to="/about" sweep={{ palette: "berry" }}>
  About
</TransitionLink>;

const router = useTransitionRouter();
router.push("/dashboard", { palette: "ember" });
```

Any other React router. Pass your own navigate function.

```tsx
import { GlimmProvider, useInterceptLinks } from "glimm-adapters/react";
import { useNavigate } from "react-router-dom";

function AutoLinks() {
  const navigate = useNavigate();
  useInterceptLinks((href) => navigate(href));
  return null;
}
```

SvelteKit.

```svelte
<script lang="ts">
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import { setupGlimm } from "glimm-adapters/svelte";

  let canvas: HTMLCanvasElement;
  onMount(() => {
    const glimm = setupGlimm({ canvas, goto });
    return () => glimm.destroy();
  });
</script>

<canvas bind:this={canvas} />
```

`setupGlimm` uses content masking where View Transitions are available, with the opaque path as the fallback. Pass `mode: "covered"` to force the opaque path for a slow route.

Vue.

```ts
import { setupGlimmVue } from "glimm-adapters/vue";

const glimm = setupGlimmVue({ canvas: canvasEl.value!, router });
onUnmounted(() => glimm.destroy());
```

`setupGlimmVue` uses content masking where View Transitions are available, with the opaque path as the fallback. Pass `mode: "covered"` to force the opaque path for a slow route.

Astro.

```astro
---
import { ClientRouter } from "astro:transitions";
---
<html transition:animate="none">
  <head><ClientRouter fallback="swap" /></head>
  <body>
    <canvas id="glimm" transition:persist="glimm-canvas"></canvas>
    <script>
      import { navigate } from "astro:transitions/client";
      import { setupGlimmAstro } from "glimm-adapters/astro";
      const canvas = document.querySelector("#glimm") as HTMLCanvasElement;
      setupGlimmAstro({ canvas, navigate, mode: "reveal" });
    </script>
  </body>
</html>
```

The masked reveal installs its own `::view-transition-*` rules for the swap: the outgoing snapshot is clipped at the band front, the incoming page is revealed underneath, and Astro's default crossfade is disabled. `transition:animate="none"` also keeps that crossfade out of the way on the opaque fallback, where the adapter waits for any remaining native `::view-transition-*` animations before revealing.

`mode: "reveal"` (the default) uses content masking where View Transitions are available. The browser snapshots the outgoing view and clips it at the moving band front (`::view-transition-old(root)`), while the incoming page is revealed behind the band. The band does not freeze at a midpoint. A route gets up to 8 seconds to commit inside the snapshot by default; set `commitTimeoutMs` to change the window (200 ms minimum, `Infinity` to wait indefinitely). If a route misses the window, the snapshot is released so the old page stays live, and the band sweeps the new view if it settles in time. A hung navigation is abandoned after the longer of 8 seconds and `commitTimeoutMs`; with `Infinity` the adapter waits until it settles. Where View Transitions are unavailable, this mode falls back to opaque cover, hold, then reveal. `mode: "covered"` forces that cover → hold → reveal path and hides a slow route behind the curtain.

`setupGlimmAstro` also returns `sweep(commit, options)` for sweeps around theme changes or other DOM updates that are not navigations. Repeated calls on the same persisted canvas reuse the live instance.

Vanilla.

```ts
import { setupGlimmVanilla } from "glimm-adapters/vanilla";
import { router } from "./router";

const glimm = setupGlimmVanilla({
  canvas: document.querySelector("#glimm")!,
  navigate: (href) => router.push(href),
});

// Any commit can ride the same sweep.
await glimm.sweep(() => applyTheme("dark")).done;
```

`setupGlimmVanilla` uses content masking where View Transitions are available, with the opaque cover, hold and reveal path as the fallback, and waits for the new view to paint before the band leaves. Pass `mode: "covered"` to force the opaque path for a slow route. Omit `navigate` for plain multi-page navigation: the adapter covers, starts the location change, and lets the browser unload. The package also includes `examples/native-css`, a JavaScript-free cross-document version built on `@view-transition` and CSS masks.

## Options

These are glimm options. Pass them as provider defaults or per-navigation overrides. Defaults shown.

| Option       | Default    | What it does                                                                                                                                                                    |
| ------------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| palette      | spectrum   | Band colors. spectrum, prism, berry, lagoon, citrus, azure, ember, a custom a b c d set, or brand CSS colors and var(--brand), read each sweep                                  |
| direction    | ltr        | Sweep side. ltr, rtl, ttb, btt, or origin to start at origin and run through the middle                                                                                         |
| origin       | [0.5, 0.5] | Start point for direction origin, as fractions of the screen from top left. [1, 1] runs from the bottom right up and left                                                       |
| easing       | ease       | Band pacing. 10 built-ins like linear, snap, back, easeOutQuart, or your own function                                                                                           |
| sweepMs      | 1100       | How long the band takes to cross                                                                                                                                                |
| outroMs      | 220        | Fade time after the crossing                                                                                                                                                    |
| midpoint     | 0.56       | Progress point where onMidpoint fires. In covered mode it splits cover and reveal; masked reveal runs the router commit during snapshot preparation                             |
| peakAlpha    | 1          | Caps band opacity, 0 to 1.5                                                                                                                                                     |
| brightness   | 1          | Scales band RGB. Try 0.85 on dark backgrounds                                                                                                                                   |
| bandTight    | 14         | Band focus. Lower reads wider and softer                                                                                                                                        |
| swellAmount  | 0.55       | Depth and iridescent swell on top of the flat band, 0 to 1. 0 restores the flat stripe                                                                                          |
| waveAmount   | 0          | Edge wobble, 0 to 2. 0 keeps a straight edge                                                                                                                                    |
| rippleAmount | 1          | Vertical ripple texture, 0 to 2                                                                                                                                                 |
| waveSpeed    | 1          | Shader motion speed, 0 to 3                                                                                                                                                     |
| feather      | auto       | Fade width in CSS px at the canvas edges. auto uses up to 24 px inside containers and turns off for full-screen canvases. 0 disables it. Change it later with ctrl.setFeather() |

Palettes and easings resolve by name. A palette can also be brand CSS colors, a list, or `var(--brand)`; `brandPalette` and `parseColor` are exported for building one directly. `sweep={{ palette: "berry", direction: "rtl" }}` overrides the provider for one navigation. Svelte, Vue, vanilla and Astro take the same shape through `defaults` and per-call options. The DOM adapters also accept `mode: "reveal" | "covered"`, `commitTimeoutMs` (default 8000, minimum 200, `Infinity` to wait indefinitely) and `origin` for `direction: "origin"`.

`curve` (default 0), `span` (default 1) and `center` (default 0.5) are `createShader` options, so set them there or through a `shaderFactory` that calls `createShader`. The controller adds `setCurve()`, `setSpan()`, `setCenter()`, `setFeather()` and `setOrigin()`, and the core exports `travelVector` and `travelFrame`. React and TanStack entries also export `GlimmScope`, `supportsHtmlInCanvas` and `usePageEffect`; `GlimmScope` accepts `origin` and `direction: "origin"`, uses its own `origin` or the `at` passed to `play()`, and applies changed `direction`, `curve`, `span`, `bandTight`, `brightness` and `swellAmount` props on the next play.

## Credit

Engine by [Noman Ijaz](https://x.com/nomandsign) via [glimm](https://glimm.dev), MIT. Source at [github.com/nomanjack/glimm](https://github.com/nomanjack/glimm). Adapters here are original. Built against glimm 0.5.0.
