# Changelog

All notable changes to `glimm-adapters` are documented here. Releases are cut
with `scripts/publish.mjs`, which owns the version bump, this changelog file and
the `release-*` tag.

## 1.3.0 (2026-12-23) · Configurable commit timeout windows

### Added

- `commitTimeoutMs` on the Astro, vanilla, Svelte and Vue adapters. Defaults to 8000 ms, clamps values below 200 ms, and accepts `Infinity` to wait indefinitely.
- Regression coverage for slow Astro and vanilla commits, `Infinity` setup keys, and hung navigations.

### Changed

- The default masked reveal and covered curtain window is now 8 seconds instead of 200 ms, so ordinary slow routes keep the masked View Transition instead of falling back after 200 ms.
- A hung navigation is abandoned after the longer of 8 seconds and `commitTimeoutMs`; with `Infinity` the adapter waits until the navigation settles. The router call keeps running.
- Shared commit timing helpers live in `timing.ts`.

### Fixed

- `setupKey` now distinguishes non-finite numbers such as `Infinity` from omitted values, so changing `commitTimeoutMs` rebuilds the adapter instance instead of reusing stale config.

## 1.2.1 (2026-12-21) · Astro root crossfade fix

### Fixed

- Cancel Astro's default root crossfade inside `setupGlimmAstro` and restore the rule after Astro replaces `<head>`, so layouts that omit `transition:animate="none"` keep the sweep visible on the opaque fallback.

## 1.2.0 (2026-12-21) · Masked View Transition reveals and glimm 0.5.0

### Added

- Masked View Transition sweeps for the Astro, Svelte, Vue and vanilla adapters. The band clips the outgoing page and reveals the incoming page underneath it. Browsers without View Transitions, and callers that set `mode: "covered"`, use the opaque cover, hold and reveal path.
- `shaderFactory`, `origin` and `direction: "origin"` support across the adapters and the covered curtain.
- Re-exports from glimm 0.5.0, including `brandPalette`, `parseColor`, `travelVector`, `travelFrame`, `PaletteInput` and `ColorString`. The React and TanStack entries also export `GlimmScope`, `supportsHtmlInCanvas` and `usePageEffect`.

### Changed

- The default palette is now `spectrum`. Custom palettes accept brand CSS colors, color lists and `var(--brand)` values, which are resolved on each sweep.
- A slow commit releases the opaque curtain after 200ms so the old page stays live. The band sweeps the new view once it arrives.

### Fixed

- Stop the outgoing snapshot from rewinding to the start when a masked sweep resets progress at the end.
- Stop Astro's `astro:after-swap` handler from re-adding transition styles during the late fallback, and release the session when `navigate` finishes without starting a View Transition.
- Start the 8 second commit deadline with the cover hold so slow routes get the full budget.
- Keep the temporary curtain above the canvas when `runVanillaSweep` runs without a curtain.

## 1.1.0 (2026-10-25) · TanStack links respect the deployed basepath

### Fixed

- TanStack Router: strip the deployed basepath before navigating, so intercepted links and `TransitionLink` no longer double-prefix the route.

## 1.0.0 (2026-10-24) · One adapter package for six routers

The package is now `glimm-adapters`: one sweep contract behind TanStack Router,
React, SvelteKit, Vue Router, Astro, and vanilla JavaScript.

### Added

- Adapters for TanStack Router, React Router, SvelteKit, Vue Router, Astro, and vanilla JavaScript.
- Reveal mode: one sweep with the route commit at the midpoint.
- Covered mode: cover → hold → reveal for routes slow enough to outrun a single sweep.
- A shared runner with link interception, skip rules, instant fallback, and reduced-motion handling.
- TanStack Router: `GlimmProvider`, `InterceptLinks`, `TransitionLink`, and `useTransitionRouter`.
- React: `GlimmProvider`, `useGlimm`, and `useInterceptLinks`.

### Fixed

- Vue: route tests mount the adapter with the matching test setup.

## 0.1.0 (2026-10-20) · Six routes, one engine

One WebGL engine, six ways in. `glimm-adapters` 0.1.0 adds the adapter layer glimm does not ship: every router gets the same sweep, the same options, and the same skip rules, with no fork of the engine.

### Added

- Adapters for TanStack Router, React Router, SvelteKit, Vue Router and Nuxt, Astro, and vanilla JavaScript.
- TanStack Router: `GlimmProvider`, `InterceptLinks`, `TransitionLink`, and `useTransitionRouter`.
- React: `GlimmProvider`, `useGlimm`, and `useInterceptLinks`, so any router with a navigate function can sweep.
- Core re-exports: `createShader`, `createCurtain`, `playCoveredSweep`, `interceptLinks`, plus every glimm palette and easing.
- Skip rules for modifier clicks, right clicks, external URLs, hashes, downloads, `target="_blank"`, and `data-glimm-skip`.
- Instant navigation when WebGL is unavailable or motion is reduced, and a server-side no-op.
