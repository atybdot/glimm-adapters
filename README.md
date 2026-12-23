# glimm-adapters

glimm's WebGL sweep transitions, wired into TanStack Router, React Router, SvelteKit, Vue Router, Nuxt and Astro, with a vanilla entry point too.

[glimm](https://glimm.dev) does the rendering. Shaders, palettes, easings and the sweep come from glimm unchanged. glimm-adapters adds the router wiring glimm doesn't ship and re-exports the glimm core and React provider. Every glimm option works the same here, so the [glimm docs](https://glimm.dev#props) apply as written.

## Why this exists

glimm ships a vanilla core, a React provider that works with any React router, and Next.js helpers. TanStack Router, SvelteKit, Vue Router, Nuxt and Astro have no official adapter. This package is one small adapter per router. It doesn't fork the engine or copy shader code.

## Install

```bash
npm install glimm-adapters
```

glimm comes with it. Don't install it separately. Then install the peer your app already uses, if you haven't. The package is ESM-only, and each router has its own import path.

| Router                 | Import                    | Main exports                                                                                                                      |
| ---------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| TanStack Router        | `glimm-adapters/tanstack` | `GlimmProvider`, `TransitionLink`, `useTransitionRouter`, `InterceptLinks`, `GlimmScope`, `supportsHtmlInCanvas`, `usePageEffect` |
| Any other React router | `glimm-adapters/react`    | `GlimmProvider`, `useInterceptLinks`, `GlimmScope`, `supportsHtmlInCanvas`, `usePageEffect`                                       |
| SvelteKit              | `glimm-adapters/svelte`   | `setupGlimm`                                                                                                                      |
| Vue Router, Nuxt       | `glimm-adapters/vue`      | `setupGlimmVue`                                                                                                                   |
| Astro                  | `glimm-adapters/astro`    | `setupGlimmAstro`                                                                                                                 |
| No router, vanilla JS  | `glimm-adapters/vanilla`  | `setupGlimmVanilla`                                                                                                               |

## Use

### TanStack Router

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

`InterceptLinks` sweeps every plain `<a>` on the page. For a single link or a programmatic navigation, use the link component and the hook.

```tsx
import { TransitionLink, useTransitionRouter } from "glimm-adapters/tanstack";

<TransitionLink to="/about" sweep={{ palette: "berry" }}>
  About
</TransitionLink>;

const router = useTransitionRouter();
router.push("/dashboard", { palette: "ember" });
```

`useTransitionRouter` also returns `replace`, `back` and `forward`. Add `noTransition` to a `TransitionLink` to skip the sweep for that link.

### Other React routers

Pass your router's navigate function. The hook wraps it.

```tsx
import { GlimmProvider, useInterceptLinks } from "glimm-adapters/react";
import { useNavigate } from "react-router-dom";

function AutoLinks() {
  const navigate = useNavigate();
  useInterceptLinks((href) => navigate(href));
  return null;
}
```

Render `AutoLinks` inside `GlimmProvider`, which must sit inside your router.

The React and TanStack entries also re-export `GlimmScope` for a sweep over one box, `supportsHtmlInCanvas`, and `usePageEffect`. `GlimmScope` accepts `origin` and `direction: "origin"`, uses its own `origin` or the `at` passed to `play()`, and applies changed `direction`, `curve`, `span`, `bandTight`, `brightness` and `swellAmount` props on the next play. The shader controller also adds `setCurve()`, `setSpan()`, `setCenter()` and `setFeather()`. `usePageEffect` returns a switch that turns the HTML-in-Canvas page effect off and remembers it on the device.

### SvelteKit

Pass `goto` yourself. The package never imports `$app/navigation`.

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

`setupGlimm` returns `{ navigate, destroy, controller }`. Call `navigate(href, overrides)` for a programmatic sweep. By default it uses content masking where View Transitions are available, with the opaque cover, hold and reveal path as the fallback. Pass `mode: "covered"` to force the opaque path for a route that can be slow.

### Vue and Nuxt

```ts
import { setupGlimmVue } from "glimm-adapters/vue";

const glimm = setupGlimmVue({ canvas: canvasEl.value!, router });
onUnmounted(() => glimm.destroy());
```

The router only needs `push`, and optionally `replace` and `back`, so vue-router and Nuxt's router both fit. The return value has `push`, `replace`, `destroy` and `controller`. By default it uses content masking where View Transitions are available, with the opaque cover, hold and reveal path as the fallback. Pass `mode: "covered"` to force the opaque path for a route that can be slow.

### Astro

Astro needs View Transitions, so add `<ClientRouter />` to your layout. Put `transition:persist` on the canvas so the WebGL context survives page swaps. The masked reveal installs its own `::view-transition-*` rules during a swap; `transition:animate="none"` keeps Astro's crossfade out of the way on the opaque fallback too.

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

Calling `setupGlimmAstro` again is safe. The adapter reuses the existing instance and re-hosts the canvas after a swap, so you don't need to guard the call yourself. If you leave out `navigate`, it covers the screen, starts the location change from the hold, and stays covered until the browser unloads.

`mode` decides how the navigation is revealed:

- `"reveal"` (default) uses content masking where View Transitions are available. The browser snapshots the outgoing view and clips it at the moving band front (`::view-transition-old(root)`), while the incoming page is revealed behind the band. The band does not freeze at a midpoint. A route gets up to 8 seconds to commit inside the snapshot by default; set `commitTimeoutMs` to change the window (200 ms minimum, `Infinity` to wait indefinitely). If a route misses the window, the snapshot is released so the old page stays live, and the band sweeps the new view if it settles in time. A hung navigation is abandoned after the longer of 8 seconds and `commitTimeoutMs`; with `Infinity` the adapter waits until it settles. Where View Transitions are unavailable, this mode falls back to opaque cover, hold, then reveal.
- `"covered"` forces the opaque path: cover, hold, reveal. The curtain hides the screen while the route commits, then the band sweeps the new page in. A slow route releases the curtain after `commitTimeoutMs` (8 seconds by default, minimum 200 ms, `Infinity` to wait indefinitely) so the old page stays live. The band sweeps the new view if it arrives before the hung-navigation cap. Use it when the route can be slow enough that the old page would otherwise sit under a finished sweep.

A multi-page navigation without `navigate` always uses the covered path, since there is no new document to reveal in the same sweep. During a sweep, a press, scroll or key ends the snapshot or curtain early and the press reaches what was under the pointer.

On the masked path the adapter drives Astro's View Transition directly: it disables the old and new crossfades, clips the outgoing snapshot at the band front, and keeps the WebGL canvas above both. On the opaque fallback, if you leave a native `::view-transition-*` animation running, the adapter waits for it to finish before revealing.

`setupGlimmAstro` also returns `sweep(commit, options)`. Use it to run a sweep around a theme change, a filter update, or any other DOM change. In masked reveal mode the commit runs inside the browser transition; where the opaque path is used it runs at the hold, so the reveal plays over the changed page.

### Vanilla JS

`setupGlimmVanilla` is the framework-free entry. Pass your router's navigation function. By default it uses content masking where View Transitions are available, with the opaque cover, hold and reveal path as the fallback. It waits for the new view to paint before the band leaves.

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

Pass `mode: "covered"` to force the opaque cover, hold and reveal path when the route can be slow enough that one band crossing is not enough time.

Omit `navigate` for a plain multi-page site: the adapter covers the screen, starts the location change from the hold, and lets the browser unload. The next page loads normally. For a real multi-page reveal without JavaScript, use the native CSS example in `examples/native-css`.

The entry also exports `navigate`, `sweep`, `destroy` and `controller`. Repeated setup on the same canvas with the same options is a no-op, so an inline script that re-runs after a swap will not double-bind.

## How it works

Each adapter listens for same-origin link clicks and plays a sweep. React and TanStack delegate to glimm's provider, which uses View Transitions to keep the outgoing view and reveal the incoming one behind the band. Vanilla, Svelte, Vue and Astro default to the same masked reveal: the outgoing page snapshot is clipped at the moving band front (`::view-transition-old(root)`), and the incoming page is revealed behind the band as it moves. The band does not freeze at the midpoint.

On the DOM adapters, a commit gets up to 8 seconds to finish inside the browser snapshot by default. Set `commitTimeoutMs` to change the window: values below 200 ms clamp to 200 ms, and `Infinity` waits indefinitely. A route that misses the window lets the snapshot go, so the outgoing page stays live and interactive while it loads. The band sweeps the new view if it settles in time. A hung navigation is abandoned after the longer of 8 seconds and `commitTimeoutMs`; the router call keeps running. With `Infinity`, the adapter waits until the navigation settles. A press, scroll or key during a sweep ends the snapshot early, and the press reaches what was under the pointer.

Where View Transitions are unavailable, reveal mode falls back to opaque cover, hold and reveal. `mode: "covered"` forces that path for slow routes and for multi-page vanilla navigation without `navigate`:

1. **Cover.** The band sweeps across the old page.
2. **Hold.** A solid curtain, filled with the page's background color, takes over and the WebGL layer goes transparent. The router commits the new route. The adapter waits for the commit and two animation frames, so the new page is painted before anything is revealed. A slower commit releases the curtain after `commitTimeoutMs` (8 seconds by default, minimum 200 ms, `Infinity` to wait indefinitely) so the old page stays live. The band sweeps the new view if it arrives before the hung-navigation cap.
3. **Reveal.** The band sweeps across the new page, and the curtain drops.

On the opaque path, Astro and vanilla also wait for any running native `::view-transition-*` animations before the reveal. Astro's `navigate()` resolves when the DOM is updated, not when its crossfade ends, so a naive reveal would play the first half of the sweep underneath the native animation. Waiting makes the adapter correct even when the host forgets to disable it.

glimm's own `playSweep` can't cover a slow commit by itself. Its band has fully left the screen by progress 1, so holding there shows the old page, and the fade-out plays over a band that is already gone. The opaque curtain fills that gap. It lives in `covered.ts` and is exported as `playCoveredSweep`.

If a route still has not committed after the hung-navigation cap, the adapter logs a warning and stops waiting for it. The cap is 8 seconds, or `commitTimeoutMs` when that is longer; `Infinity` removes it. The router call itself keeps running. If the commit throws, the adapter logs the error and drops the sweep. A second click during a sweep interrupts the first.

## Links that skip the sweep

These navigate immediately.

- Clicks with a modifier key, and any non-left button
- External URLs and links with `target` other than `_self`
- Same-page hash links
- Links with a `download` attribute or no `href`
- Anything marked `data-glimm-skip`
- Events an earlier capture-phase handler already called `preventDefault()` on

To change the rules, pass `shouldIntercept` in the intercept options. It replaces the default check.

## Fallbacks

- **No WebGL.** `createShader` returns `null` and navigation runs at once.
- **Server rendering.** Every entry point does nothing without `window` and `document`.
- **Reduced motion.** With `prefers-reduced-motion: reduce`, navigation is instant. Pass `reducedMotion: "sweep"` to play the sweep anyway.

## Options

These are glimm options. Set them as provider defaults, or override them for one navigation, as in `sweep={{ palette: "berry", direction: "rtl" }}`. Svelte, Vue and Astro take the same values through `defaults` and per-call options.

| Option       | Default      | What it does                                                                                                                                                                                                                   |
| ------------ | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| palette      | spectrum     | Band colors. `spectrum`, `prism`, `berry`, `lagoon`, `citrus`, `azure`, `ember`, a custom `{a, b, c, d}` set, or brand CSS colors such as `#0088FF`, a list, or `var(--brand)`                                                 |
| direction    | ltr          | Sweep side. `ltr`, `rtl`, `ttb`, `btt`, or `origin` to start at `origin` and run through the middle                                                                                                                            |
| origin       | `[0.5, 0.5]` | Start point for `direction: "origin"`, as fractions of the screen from the top left. `[1, 1]` runs from the bottom right up and left. Accepted by `GlimmProvider`, `playSweep` and `createShader`                              |
| easing       | ease         | Band pacing. Ten built-ins including `linear`, `snap`, `back` and `easeOutQuart`, or your own function                                                                                                                         |
| sweepMs      | 1100         | Time for the band to cross                                                                                                                                                                                                     |
| outroMs      | 220          | Fade time after the crossing                                                                                                                                                                                                   |
| midpoint     | 0.56         | Progress point where `onMidpoint` fires, clamped to 0.1 to 0.9. In covered mode it splits cover and reveal; masked reveal runs the router commit during snapshot preparation                                                   |
| peakAlpha    | 1            | Caps band opacity, 0 to 1.5                                                                                                                                                                                                    |
| brightness   | 1            | Scales band RGB. Try 0.85 on dark backgrounds                                                                                                                                                                                  |
| bandTight    | 14           | Band focus. Lower values give a wider, softer band                                                                                                                                                                             |
| swellAmount  | 0.55         | Depth and iridescent swell on top of the flat band, 0 to 1. `0` restores the flat stripe                                                                                                                                       |
| waveAmount   | 0            | Edge wobble, 0 to 2. At 0 the edge is straight                                                                                                                                                                                 |
| rippleAmount | 1            | Vertical ripple texture, 0 to 2                                                                                                                                                                                                |
| waveSpeed    | 1            | Shader animation speed, 0 to 3                                                                                                                                                                                                 |
| feather      | `auto`       | Fade width in CSS px at the canvas edges. `auto` uses up to 24 px inside containers (15% of the shorter side on small boxes) and turns off for full-screen canvases. `0` disables it. Change it later with `ctrl.setFeather()` |

**Brand colors.** `palette` reads CSS colors, lists and custom properties such as `var(--brand)` on each sweep, so a theme switch shows on the next one. A single color spreads a little either side in hue, and colors darker than the band are lifted to its lightness with hue and saturation kept. `brandPalette` and `parseColor` are exported from `glimm-adapters` for building a palette directly.

**Curve, span and center.** `curve` (default `0`), `span` (default `1`) and `center` (default `0.5`) are `createShader` options. Set them on `createShader`, or pass a `shaderFactory` that calls `createShader` with them on `GlimmProvider`. `curve` bends the band's ends behind its middle, `span` sets how much of the cross axis it covers, and `center` moves where they center. The shader controller also adds `setCurve()`, `setSpan()`, `setCenter()`, `setFeather()` and `setOrigin()`, and the core exports `travelVector` and `travelFrame`.

**GlimmScope.** The React and TanStack entries re-export `GlimmScope`, `supportsHtmlInCanvas` and `usePageEffect`. `GlimmScope` sweeps one box and moves the content under the band where HTML-in-Canvas is available. Changed `direction`, `curve`, `span`, `bandTight`, `brightness` and `swellAmount` props now reach the band on the next play.

## Credit

The engine is [glimm](https://glimm.dev) by [Noman Ijaz](https://x.com/nomandsign), MIT.
glimm-adapters is built against glimm 0.5.0. The adapters here are original.

## Development

Local setup, the example apps, the docs site and the release process are in [CONTRIBUTING.md](CONTRIBUTING.md).
