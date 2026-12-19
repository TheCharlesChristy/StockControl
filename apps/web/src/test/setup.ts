import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

function createMediaQueryList(query: string, isDesktop: boolean): MediaQueryList {
  return {
    matches: isDesktop && query.includes("min-width"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn((): boolean => false),
  };
}

export function setDesktopViewport(isDesktop: boolean): void {
  window.matchMedia = vi.fn((query: string) => createMediaQueryList(query, isDesktop));
}

/**
 * A phone-width screen: only the max-width queries match, so anything written
 * as "below the sm breakpoint" is true and anything "from md up" is not.
 */
export function setPhoneViewport(): void {
  window.matchMedia = vi.fn((query: string) => ({
    ...createMediaQueryList(query, false),
    matches: query.includes("max-width"),
  }));
}

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn((query: string) => createMediaQueryList(query, true)),
});

/* jsdom draws nothing, so it has nothing to scroll. */
Element.prototype.scrollIntoView = vi.fn();

/*
 * jsdom has neither a layout engine nor the pointer-capture API, both of which
 * the map canvas relies on. Stub them so components can mount; tests that care
 * about geometry install their own sizes with `mockCanvasLayout`.
 */
class TestResizeObserver implements ResizeObserver {
  public constructor(callback: ResizeObserverCallback) {
    void callback;
  }

  public observe(): void {
    /*
     * Deliberately inert: jsdom never resizes anything, and firing the callback
     * synchronously from observe() re-enters React during commit. Code that
     * needs a first measurement takes it itself.
     */
  }

  public unobserve(): void {
    /* Nothing is scheduled, so there is nothing to cancel. */
  }

  public disconnect(): void {
    /* Nothing is scheduled, so there is nothing to cancel. */
  }
}

globalThis.ResizeObserver = TestResizeObserver;

Element.prototype.setPointerCapture = function setPointerCapture(): void {
  /* Capture is a no-op here; events already dispatch to the target under test. */
};
Element.prototype.releasePointerCapture = function releasePointerCapture(): void {
  /* See setPointerCapture. */
};
Element.prototype.hasPointerCapture = function hasPointerCapture(): boolean {
  return false;
};

afterEach((): void => {
  cleanup();
  window.sessionStorage.clear();
  window.localStorage.clear();
  document.title = "";
  setDesktopViewport(true);
});

/*
 * jsdom has no object URLs. Vitest fills the gap with a shim that reads Blob
 * internals, which jsdom 31 stopped exposing, so every photo preview threw.
 * Tests that care which URLs were made spy on these and replace them.
 */
URL.createObjectURL = vi.fn(() => "blob:test-preview");
URL.revokeObjectURL = vi.fn();
