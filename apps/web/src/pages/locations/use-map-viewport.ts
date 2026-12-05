import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";

import type { Point } from "./geometry";
import { useLatestRef } from "./use-latest-ref";
import {
  FIT_PADDING,
  ZOOM_STEP,
  blendViewports,
  clampScale,
  clampViewport,
  fitScaleFor,
  frameRegion,
  identityViewport,
  noInsets,
  panBy,
  wholeMapRegion,
  zoomAt,
  zoomPercent,
  type Insets,
  type MapRegion,
  type Size,
  type Viewport,
} from "./viewport";

/*
 * Frames, not milliseconds: the animation steps once per paint, so it needs no
 * clock and a test that runs frames synchronously finishes it immediately. At
 * 60 Hz this is about a third of a second.
 */
const FLY_FRAMES = 18;
/* Flying to one shelf should not zoom in further than this many times the fit. */
const FLY_MAX_FIT_FACTOR = 6;

export interface MapViewportController {
  readonly viewport: Viewport;
  readonly size: Size;
  readonly fitScale: number;
  readonly zoomPercentage: number;
  readonly spaceHeld: boolean;
  /**
   * Callback ref. The canvas only mounts once a map has loaded, so a plain ref
   * would still be null when the observer effect ran and the viewport would
   * never be measured.
   */
  readonly attachContainer: (element: HTMLDivElement | null) => void;
  /** Canvas box, measured once per gesture rather than once per pointer move. */
  readonly rectRef: RefObject<DOMRect>;
  readonly refreshRect: () => DOMRect;
  readonly applyViewport: (next: Viewport) => void;
  readonly zoomByStep: (steps: number) => void;
  readonly zoomToPoint: (anchor: Point, nextScale: number) => void;
  readonly fit: () => void;
  /**
   * Sets what "everything" means — the area the locations actually cover — and
   * frames it. Until the user pans or zooms, a resize keeps it framed.
   */
  readonly frame: (region: MapRegion | null, insets?: Insets) => void;
  /** Glides to a region, keeping it clear of the panels floating over the map. */
  readonly flyTo: (region: MapRegion, insets: Insets) => void;
  /** Pans only if the region is hidden behind a panel; never changes the zoom. */
  readonly reveal: (region: MapRegion, insets: Insets) => void;
  /** Returns true when the key was a viewport shortcut and has been handled. */
  readonly handleKey: (event: React.KeyboardEvent) => boolean;
}

const emptyRect = (): DOMRect => ({
  x: 0,
  y: 0,
  left: 0,
  top: 0,
  right: 0,
  bottom: 0,
  width: 0,
  height: 0,
  toJSON: () => ({}),
});

/**
 * Owns pan and zoom for the map canvas.
 *
 * The transform lives here rather than on the `<svg>` as a CSS `scale()`: the
 * old approach zoomed about the element centre inside an `overflow: hidden` box,
 * so magnified content was clipped and unreachable, and the Pan tool had nothing
 * to drive at all.
 */
export function useMapViewport(): MapViewportController {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const rectRef = useRef<DOMRect>(emptyRect());
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [viewport, setViewport] = useState<Viewport>(identityViewport);
  const [spaceHeld, setSpaceHeld] = useState(false);
  /* Until the user pans or zooms, a resize refits rather than stranding the map. */
  const adjustedRef = useRef(false);
  const homeRef = useRef<MapRegion>(wholeMapRegion);
  /* What "everything" must stay clear of, such as the search box floating over the map. */
  const homeInsetsRef = useRef<Insets>(noInsets);
  const animationRef = useRef<number | null>(null);
  const sizeRef = useLatestRef(size);
  const viewportRef = useLatestRef(viewport);

  const fitScale = useMemo(() => fitScaleFor(size), [size]);

  const attachContainer = useCallback((element: HTMLDivElement | null): void => {
    containerRef.current = element;
    setContainer(element);
  }, []);

  const refreshRect = useCallback((): DOMRect => {
    const element = containerRef.current;
    if (element !== null) rectRef.current = element.getBoundingClientRect();
    return rectRef.current;
  }, []);

  /* Falls back to the measured box if a gesture beats the first size update. */
  const currentSize = useCallback((): Size => {
    const known = sizeRef.current;
    if (known.width > 0 && known.height > 0) return known;
    const rect = rectRef.current;
    return { width: rect.width, height: rect.height };
  }, [sizeRef]);

  const stopAnimation = useCallback((): void => {
    if (animationRef.current !== null) cancelAnimationFrame(animationRef.current);
    animationRef.current = null;
  }, []);

  /* Anything the user does takes over from a glide that is still running. */
  const applyViewport = useCallback(
    (next: Viewport): void => {
      stopAnimation();
      adjustedRef.current = true;
      setViewport(clampViewport(next, currentSize()));
    },
    [currentSize, stopAnimation],
  );

  const animateTo = useCallback(
    (target: Viewport): void => {
      stopAnimation();
      adjustedRef.current = true;
      const clamped = clampViewport(target, currentSize());
      /* Someone who asked their system for less motion gets the destination at once. */
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        setViewport(clamped);
        return;
      }
      const from = viewportRef.current;
      let frame = 0;
      const step = (): void => {
        frame += 1;
        const progress = Math.min(frame / FLY_FRAMES, 1);
        setViewport(clampViewport(blendViewports(from, clamped, progress), currentSize()));
        animationRef.current = progress < 1 ? requestAnimationFrame(step) : null;
      };
      animationRef.current = requestAnimationFrame(step);
    },
    [currentSize, stopAnimation, viewportRef],
  );

  const homeViewport = useCallback(
    (size: Size): Viewport =>
      frameRegion(size, homeRef.current, homeInsetsRef.current, FIT_PADDING * 2),
    [],
  );

  const fit = useCallback((): void => {
    animateTo(homeViewport(currentSize()));
    /* Back to "everything": a resize should keep it framed again. */
    adjustedRef.current = false;
  }, [animateTo, currentSize, homeViewport]);

  const frame = useCallback(
    (region: MapRegion | null, insets: Insets = noInsets): void => {
      stopAnimation();
      homeRef.current = region ?? wholeMapRegion;
      homeInsetsRef.current = insets;
      adjustedRef.current = false;
      const size = currentSize();
      if (size.width > 0 && size.height > 0) setViewport(homeViewport(size));
    },
    [currentSize, homeViewport, stopAnimation],
  );

  const flyTo = useCallback(
    (region: MapRegion, insets: Insets): void => {
      const size = currentSize();
      animateTo(
        frameRegion(size, region, insets, FIT_PADDING * 3, fitScaleFor(size) * FLY_MAX_FIT_FACTOR),
      );
    },
    [animateTo, currentSize],
  );

  const reveal = useCallback(
    (region: MapRegion, insets: Insets): void => {
      const size = currentSize();
      const current = viewportRef.current;
      const centreX = ((region.minX + region.maxX) / 2) * current.scale + current.offsetX;
      const centreY = ((region.minY + region.maxY) / 2) * current.scale + current.offsetY;
      const visible =
        centreX >= insets.left &&
        centreX <= size.width - insets.right &&
        centreY >= insets.top &&
        centreY <= size.height - insets.bottom;
      if (visible) return;
      animateTo(
        panBy(
          current,
          insets.left + (size.width - insets.left - insets.right) / 2 - centreX,
          insets.top + (size.height - insets.top - insets.bottom) / 2 - centreY,
        ),
      );
    },
    [animateTo, currentSize, viewportRef],
  );

  const zoomToPoint = useCallback(
    (anchor: Point, nextScale: number): void => {
      applyViewport(
        zoomAt(viewportRef.current, anchor, clampScale(nextScale, fitScaleFor(currentSize()))),
      );
    },
    [applyViewport, currentSize, viewportRef],
  );

  const zoomByStep = useCallback(
    (steps: number): void => {
      const size = currentSize();
      zoomToPoint(
        { x: size.width / 2, y: size.height / 2 },
        viewportRef.current.scale * ZOOM_STEP ** steps,
      );
    },
    [currentSize, viewportRef, zoomToPoint],
  );

  /* Measure the canvas, and keep the map framed while the user has not moved it. */
  useEffect(() => {
    const element = container;
    if (element === null) return;

    const measure = (): void => {
      const rect = element.getBoundingClientRect();
      rectRef.current = rect;
      const next = { width: rect.width, height: rect.height };
      setSize((current) =>
        current.width === next.width && current.height === next.height ? current : next,
      );
      setViewport((current) =>
        adjustedRef.current ? clampViewport(current, next) : homeViewport(next),
      );
    };

    /* Take the first measurement rather than waiting on the observer's own. */
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return (): void => {
      observer.disconnect();
    };
  }, [container, homeViewport]);

  useEffect(() => stopAnimation, [stopAnimation]);

  /*
   * React registers wheel listeners passively, so preventDefault() from an
   * onWheel prop is ignored and the page scrolls underneath the map. The
   * listener has to be attached by hand.
   */
  useEffect(() => {
    const element = container;
    if (element === null) return;

    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const rect = rectRef.current.width === 0 ? refreshRect() : rectRef.current;
      const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      /*
       * The wheel zooms, as it does on every other map. A trackpad pinch arrives
       * as a wheel event with ctrlKey set and much smaller deltas, so it gets a
       * steeper curve to feel the same.
       */
      const sensitivity = event.ctrlKey || event.metaKey ? 100 : 400;
      zoomToPoint(anchor, viewportRef.current.scale * Math.exp(-event.deltaY / sensitivity));
    };

    element.addEventListener("wheel", onWheel, { passive: false });
    return (): void => {
      element.removeEventListener("wheel", onWheel);
    };
  }, [container, refreshRect, viewportRef, zoomToPoint]);

  /* A blur while space is held would otherwise leave the canvas stuck in pan mode. */
  useEffect(() => {
    if (!spaceHeld) return;
    const release = (): void => {
      setSpaceHeld(false);
    };
    window.addEventListener("blur", release);
    return (): void => {
      window.removeEventListener("blur", release);
    };
  }, [spaceHeld]);

  const handleKey = useCallback(
    (event: React.KeyboardEvent): boolean => {
      if (event.key === " ") {
        setSpaceHeld(event.type === "keydown");
        return true;
      }
      if (event.type !== "keydown") return false;
      if (event.key === "+" || event.key === "=") {
        zoomByStep(1);
        return true;
      }
      if (event.key === "-" || event.key === "_") {
        zoomByStep(-1);
        return true;
      }
      if (event.key === "0") {
        fit();
        return true;
      }
      return false;
    },
    [fit, zoomByStep],
  );

  return {
    viewport,
    size,
    fitScale,
    zoomPercentage: zoomPercent(viewport, fitScale),
    spaceHeld,
    attachContainer,
    rectRef,
    refreshRect,
    applyViewport,
    zoomByStep,
    zoomToPoint,
    fit,
    frame,
    flyTo,
    reveal,
    handleKey,
  };
}
