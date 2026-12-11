import { useEffect, useRef, useState } from "react";

/**
 * The text of a reply as it should be shown right now.
 *
 * The server sends text in lumps of whatever size the provider chose, so
 * showing each lump the moment it lands reads as stutter: nothing, then a
 * sentence. This reveals the same text at a steady pace instead, quicker when
 * it has fallen a long way behind so it never lags the real answer by more than
 * a moment.
 *
 * A reply that is not streaming (history, or one that has finished) is shown
 * whole, so nothing is ever held back from somebody who opens an old chat or
 * asks their device to reduce motion.
 */
export function useSmoothText(target: string, streaming: boolean): string {
  const [shown, setShown] = useState(streaming ? 0 : target.length);
  const targetRef = useRef(target);
  const shownRef = useRef(shown);

  useEffect(() => {
    targetRef.current = target;
  }, [target]);

  useEffect(() => {
    if (!streaming || prefersReducedMotion()) {
      shownRef.current = targetRef.current.length;
      setShown(shownRef.current);
      return undefined;
    }
    let frame = 0;
    const tick = (): void => {
      const goal = targetRef.current.length;
      const behind = goal - shownRef.current;
      if (behind > 0) {
        // A fraction of the backlog, never less than one character a frame.
        shownRef.current = Math.min(goal, shownRef.current + Math.max(1, Math.ceil(behind / 10)));
        setShown(shownRef.current);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [streaming]);

  return streaming ? target.slice(0, shown) : target;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * While a table is still arriving its last line is half a row, which the
 * reader would see as stray bars and a cut-off word. Hold that line back until
 * it is whole; the next lump of text completes it.
 */
export function withoutUnfinishedTableRow(text: string): string {
  const cut = text.lastIndexOf("\n") + 1;
  const last = text.slice(cut);
  return last.startsWith("|") && !last.trimEnd().endsWith("|") ? text.slice(0, cut) : text;
}
