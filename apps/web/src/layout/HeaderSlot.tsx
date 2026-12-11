import { createContext, useContext, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * The spot in the app header just after the page title. A page that has a
 * control of its own for "which one am I looking at" (the Assistant's chats)
 * puts it here, so it reads as part of the title instead of a second bar under
 * it. It is null until the header has drawn, and outside the app shell.
 */
export const HeaderSlotContext = createContext<HTMLElement | null>(null);

export const useHeaderSlot = (): HTMLElement | null => useContext(HeaderSlotContext);

export function InHeaderSlot({
  slot,
  children,
}: {
  readonly slot: HTMLElement;
  readonly children: ReactNode;
}): ReactElement {
  return createPortal(children, slot);
}
