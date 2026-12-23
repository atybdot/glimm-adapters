# Framework playground

Six small apps, one per adapter entry. Every app renders the same two pages, so the only variable
is the transition.

| App        | Adapter                   | Port | Sweep                             |
| ---------- | ------------------------- | ---- | --------------------------------- |
| `vanilla`  | `glimm-adapters/vanilla`  | 4601 | reveal (masked where supported)   |
| `react`    | `glimm-adapters/react`    | 4602 | provider (masked where supported) |
| `vue`      | `glimm-adapters/vue`      | 4603 | reveal (masked where supported)   |
| `svelte`   | `glimm-adapters/svelte`   | 4604 | reveal (masked where supported)   |
| `tanstack` | `glimm-adapters/tanstack` | 4605 | provider (masked where supported) |
| `astro`    | `glimm-adapters/astro`    | 4606 | reveal (masked where supported)   |

## Run everything

```bash
pnpm install
pnpm dev:examples
```

Then open <http://localhost:4601>, <http://localhost:4602>, and so on. Each app is independent; you
can also start one:

```bash
pnpm --filter @glimm-examples/react dev
```

## Run a production build

```bash
pnpm build:examples
pnpm --filter @glimm-examples/react preview
```

Builds use `/example/<framework>/` as their base, matching the docs site. Preview serves the app at
<http://localhost:4602/example/react/>. Dev keeps the root, so `pnpm dev:examples` is unchanged.

## What to check

- Click the **glimm-adapters** wordmark to leave the demo. A staged build goes to `/`; dev goes to
  the docs site at <https://glimm-adapters.localhost>.

- Open **Second page** and then **Back to the demo**. The page should swap exactly once per click.
- Switch between the **Wiring** and **Agent prompt** tabs. Both copy from the one button, and the
  layout should not jump.
- Watch the canvas across the swap. Only the page should change; the canvas must survive.
- Use the browser back/forward buttons. They should land on the right page without a stuck curtain.
- Compare the adapter apps with React and TanStack. The DOM adapters use the same masked reveal
  where View Transitions are available: the outgoing view is clipped at the moving band front and
  the incoming view is revealed behind it. Where View Transitions are unavailable, or with
  `mode: "covered"`, they use cover → hold → reveal; a slow commit releases the cover after
  `commitTimeoutMs` (8 seconds by default, 200 ms minimum, `Infinity` to wait indefinitely) so the
  old page stays live. A hung navigation is abandoned after the longer of 8 seconds and
  `commitTimeoutMs`; the router call keeps running.
- Open DevTools and look for duplicate canvases or a growing number of click listeners after a few
  navigations.

## Notes

- Framework marks live in `shared/public/logos`. Every app points `publicDir` at that folder, so the
  repository keeps one source copy while each build still emits the marks under `<base>logos/`.

- Apps import `glimm-adapters` from the workspace, which resolves to `packages/glimm-adapters/dist`.
  After editing the package source, rebuild it before reloading:

  ```bash
  pnpm build:lib
  ```

  For continuous rebuilds, run `pnpm --filter glimm-adapters dev` in another terminal.

- React and TanStack use glimm's React provider (`GlimmProvider`), which owns the canvas and the
  sweep. The other apps pass a DOM canvas to their adapter.

- The vanilla and Svelte apps use a tiny `history.pushState` router so the demo stays dependency
  free. Their navigate callbacks only commit the route. The adapter runs the commit during the
  View Transition snapshot where supported, or at the curtain hold on the opaque fallback, and
  waits for the new view before the band leaves.

- If you change a port, update the app's `vite.config.ts` (or `astro.config.mjs`) and the table above.
