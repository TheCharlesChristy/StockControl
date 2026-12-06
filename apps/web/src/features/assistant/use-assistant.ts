import type {
  AiImageInput,
  AssistantActionView,
  AssistantConversationSummary,
  AssistantMessageView,
  AssistantStepView,
  AssistantStreamEvent,
} from "@stockcontrol/contracts";
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError } from "../../api/ApiClient";
import { useApi } from "../../api/ApiContext";

export interface ThreadMessage extends AssistantMessageView {
  /** True while the reply is still being written. */
  readonly streaming?: boolean;
  readonly liveImages?: readonly AiImageInput[];
}

export interface FailedSend {
  readonly text: string;
  readonly images: readonly AiImageInput[];
}

export interface AssistantChat {
  readonly conversations: readonly AssistantConversationSummary[];
  readonly conversationId: string | undefined;
  readonly messages: readonly ThreadMessage[];
  readonly loading: boolean;
  readonly busy: boolean;
  /** Why the last send failed, in the app's own words. */
  readonly error: string | null;
  readonly deciding: ReadonlySet<string>;
  /** Only ever called from the Send button or Enter: there is no automatic caller. */
  readonly send: (text: string, images: readonly AiImageInput[]) => void;
  readonly stop: () => void;
  readonly open: (id: string) => void;
  readonly startNew: () => void;
  readonly remove: (id: string) => Promise<void>;
  readonly decide: (actionId: string, decision: "confirm" | "cancel") => void;
  readonly clearError: () => void;
}

const asMessage = (caught: unknown): string =>
  caught instanceof ApiError
    ? (Object.values(caught.errors ?? {}).flat()[0] ?? caught.message)
    : "Could not reach StockControl. Check your connection and try again.";

const upsertStep = (
  steps: readonly AssistantStepView[],
  step: AssistantStepView,
): readonly AssistantStepView[] =>
  steps.some((existing) => existing.id === step.id)
    ? steps.map((existing) => (existing.id === step.id ? step : existing))
    : [...steps, step];

const STREAMING_ID = "streaming-reply";

/**
 * The chat's state. Two things are deliberate:
 *
 * - Nothing here calls the provider except `send`, which the page calls only
 *   from the Send button or Enter. Opening the page, opening a conversation and
 *   confirming a change are all free.
 * `onSettled` runs after every send, however it ended, so the page can refresh
 * the month's spend, which a send is the only thing that changes.
 *
 * - A message the server refused before it began (no AI configured, the monthly
 *   limit reached, a rate limit) is handed back through `onRefused`, so what the person
 *   typed is never lost to an error banner.
 */
export function useAssistant(
  onSettled: () => void,
  onRefused: (failed: FailedSend) => void,
): AssistantChat {
  const api = useApi();
  const [conversations, setConversations] = useState<readonly AssistantConversationSummary[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<readonly ThreadMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<ReadonlySet<string>>(new Set());
  const controller = useRef<AbortController | undefined>(undefined);
  const settled = useRef(onSettled);
  const refused = useRef(onRefused);
  useEffect(() => {
    settled.current = onSettled;
    refused.current = onRefused;
  }, [onSettled, onRefused]);
  const activeId = useRef<string | undefined>(undefined);

  const refreshList = useCallback(async (): Promise<void> => {
    try {
      setConversations((await api.assistantConversations()).conversations);
    } catch {
      // The list is a convenience; a failure to refresh it is not worth a banner.
    }
  }, [api]);

  useEffect(() => {
    const abort = new AbortController();
    api
      .assistantConversations(abort.signal)
      .then((response) => {
        setConversations(response.conversations);
      })
      .catch(() => undefined);
    return () => {
      abort.abort();
    };
  }, [api]);

  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );

  const open = useCallback(
    (id: string): void => {
      controller.current?.abort();
      activeId.current = id;
      setConversationId(id);
      setError(null);
      setLoading(true);
      setMessages([]);
      api
        .assistantConversation(id)
        .then((conversation) => {
          if (activeId.current === id) setMessages(conversation.messages);
        })
        .catch((caught: unknown) => {
          if (activeId.current === id) setError(asMessage(caught));
        })
        .finally(() => {
          if (activeId.current === id) setLoading(false);
        });
    },
    [api],
  );

  const startNew = useCallback((): void => {
    controller.current?.abort();
    activeId.current = undefined;
    setConversationId(undefined);
    setMessages([]);
    setError(null);
    setBusy(false);
  }, []);

  const send = useCallback(
    (text: string, images: readonly AiImageInput[]): void => {
      if (controller.current !== undefined) return;
      const abort = new AbortController();
      controller.current = abort;
      setBusy(true);
      setError(null);

      const userMessage: ThreadMessage = {
        id: `local-${String(Date.now())}`,
        role: "user",
        text,
        steps: [],
        actions: [],
        imageCount: images.length,
        cost: null,
        createdAt: new Date().toISOString(),
      };
      const reply: ThreadMessage = {
        id: STREAMING_ID,
        role: "assistant",
        text: "",
        steps: [],
        actions: [],
        imageCount: 0,
        cost: null,
        createdAt: new Date().toISOString(),
        streaming: true,
        liveImages: images,
      };
      setMessages((existing) => [...existing, userMessage, reply]);

      let progressed = false;
      let failure: string | null = null;
      const patchReply = (change: (message: ThreadMessage) => ThreadMessage): void => {
        setMessages((existing) =>
          existing.map((message) => (message.id === STREAMING_ID ? change(message) : message)),
        );
      };

      const onEvent = (event: AssistantStreamEvent): void => {
        switch (event.type) {
          case "conversation":
            activeId.current = event.conversation.id;
            setConversationId(event.conversation.id);
            return;
          case "text":
            progressed = true;
            patchReply((message) => ({ ...message, text: message.text + event.delta }));
            return;
          case "step":
            progressed = true;
            patchReply((message) => ({ ...message, steps: upsertStep(message.steps, event.step) }));
            return;
          case "action":
            progressed = true;
            patchReply((message) => ({
              ...message,
              actions: message.actions.some((action) => action.id === event.action.id)
                ? message.actions
                : [...message.actions, event.action],
            }));
            return;
          case "done":
            progressed = true;
            setMessages((existing) =>
              existing.map((message) =>
                message.id === STREAMING_ID ? { ...event.message, liveImages: images } : message,
              ),
            );
            return;
          case "error":
            failure = event.message;
            return;
        }
      };

      api
        .assistantSend(
          {
            text,
            ...(images.length === 0 ? {} : { images }),
            ...(conversationId === undefined ? {} : { conversationId }),
          },
          onEvent,
          abort.signal,
        )
        .catch((caught: unknown) => {
          if (abort.signal.aborted) return;
          failure = asMessage(caught);
        })
        .finally(() => {
          controller.current = undefined;
          setBusy(false);
          if (failure !== null) setError(failure);
          setMessages((existing) => {
            const settled = existing.map((message) =>
              message.id === STREAMING_ID ? { ...message, streaming: false } : message,
            );
            if (failure !== null && !progressed) {
              // Nothing happened on the server: drop both bubbles and give the
              // draft back, so an error never costs somebody their message.
              return settled.filter(
                (message) => message.id !== STREAMING_ID && message.id !== userMessage.id,
              );
            }
            return settled;
          });
          if (failure !== null && !progressed) refused.current({ text, images });
          void refreshList();
          settled.current();
        });
    },
    [api, conversationId, refreshList],
  );

  const stop = useCallback((): void => {
    controller.current?.abort();
  }, []);

  const remove = useCallback(
    async (id: string): Promise<void> => {
      await api.assistantDeleteConversation(id);
      if (activeId.current === id) startNew();
      await refreshList();
    },
    [api, refreshList, startNew],
  );

  const decide = useCallback(
    (actionId: string, decision: "confirm" | "cancel"): void => {
      setDeciding((existing) => new Set(existing).add(actionId));
      api
        .assistantDecide(actionId, decision)
        .then((updated: AssistantActionView) => {
          setMessages((existing) =>
            existing.map((message) => ({
              ...message,
              actions: message.actions.map((action) =>
                action.id === updated.id ? updated : action,
              ),
            })),
          );
        })
        .catch((caught: unknown) => {
          setError(asMessage(caught));
        })
        .finally(() => {
          setDeciding((existing) => {
            const next = new Set(existing);
            next.delete(actionId);
            return next;
          });
        });
    },
    [api],
  );

  return {
    conversations,
    conversationId,
    messages,
    loading,
    busy,
    error,
    deciding,
    send,
    stop,
    open,
    startNew,
    remove,
    decide,
    clearError: () => {
      setError(null);
    },
  };
}
