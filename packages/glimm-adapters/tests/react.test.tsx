import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const mocks = vi.hoisted(() => {
  const sweep = vi.fn<(navigate: () => void | Promise<void>) => unknown>();
  return { sweep };
});

vi.mock("glimm/react", () => ({
  GlimmProvider: ({ children }: { children: ReactNode }) => children,
  GlimmScope: () => null,
  useGlimm: () => ({ sweep: mocks.sweep, defaults: {} }),
  PALETTES: {},
  EASINGS: {},
  brandPalette: () => null,
  supportsHtmlInCanvas: () => false,
  usePageEffect: () => [false, () => {}],
  getPageEffect: () => false,
  setPageEffect: () => {},
}));

import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { useInterceptLinks } from "../src/react.js";
import { mountPages, pageMounted, renderPage } from "./support/timing.js";

function App({ goto }: { goto: (href: string) => Promise<void> }) {
  useInterceptLinks(goto);
  return <a href="/b">Page B</a>;
}

describe("useInterceptLinks", () => {
  let root: Root | null = null;
  let container: HTMLDivElement;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true;
    mocks.sweep.mockReset();
    mountPages();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    root = null;
    container.remove();
  });

  it("hands glimm a promise that resolves after the router rendered page B", async () => {
    let navigateResult: unknown;
    const goto = vi.fn<() => Promise<void>>(async () => {
      renderPage("b");
    });

    mocks.sweep.mockImplementation((navigate: () => void | Promise<void>) => {
      navigateResult = navigate();
      return {
        midpoint: Promise.resolve(),
        done: Promise.resolve(),
        cancel: () => {},
      };
    });

    await act(async () => {
      root!.render(<App goto={goto} />);
    });

    const anchor = container.querySelector("a")!;
    await act(async () => {
      anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    });

    expect(mocks.sweep).toHaveBeenCalledTimes(1);
    expect(navigateResult).toBeInstanceOf(Promise);
    await expect(navigateResult as Promise<void>).resolves.toBeUndefined();
    expect(goto).toHaveBeenCalledWith("/b");
    expect(pageMounted("b")).toBe(true);
  });
});
