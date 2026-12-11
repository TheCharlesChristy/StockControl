import { ThemeProvider } from "@mui/material";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { HeaderSlotContext } from "../../layout/HeaderSlot";
import { stockControlTheme } from "../../theme";
import { ChatMenu, groupOf } from "./ChatMenu";
import type { AssistantChat } from "./use-assistant";

const chat = {
  conversations: [],
  conversationId: undefined,
  startNew: vi.fn(),
} as unknown as AssistantChat;

describe("where the chats control sits", () => {
  // Charles asked for it beside the page title rather than in a bar of its own.
  it("goes into the app header, next to the title, on a wide screen", () => {
    const slot = document.createElement("div");
    document.body.append(slot);
    render(
      <ThemeProvider theme={stockControlTheme}>
        <HeaderSlotContext.Provider value={slot}>
          <ChatMenu chat={chat} status={undefined} phone={false} headerSlot={slot} />
        </HeaderSlotContext.Provider>
      </ThemeProvider>,
    );
    expect(slot).toContainElement(screen.getByRole("button", { name: /^Your chats/u }));
    slot.remove();
  });

  it("stays in the page on a phone, where the header has no room", () => {
    const slot = document.createElement("div");
    document.body.append(slot);
    render(
      <ThemeProvider theme={stockControlTheme}>
        <ChatMenu chat={chat} status={undefined} phone headerSlot={slot} />
      </ThemeProvider>,
    );
    expect(slot).not.toContainElement(screen.getByRole("button", { name: /^Your chats/u }));
    slot.remove();
  });
});

describe("grouping chats by age", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  it("puts today, the last week and anything older under their own headings", () => {
    expect(groupOf("2026-12-11T08:00:00Z", now)).toBe("Today");
    expect(groupOf("2026-12-07T08:00:00Z", now)).toBe("Previous 7 days");
    expect(groupOf("2026-11-20T08:00:00Z", now)).toBe("Older");
  });
});
