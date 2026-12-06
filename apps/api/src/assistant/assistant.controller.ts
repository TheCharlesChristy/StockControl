import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import type {
  AssistantActionView,
  AssistantConversationListResponse,
  AssistantConversationView,
  AssistantSendRequest,
  AssistantStreamEvent,
} from "@stockcontrol/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import { API_TOKENS } from "../api.tokens";
import { requireCapability } from "../auth/request-context";
import { bodyOf } from "../inventory/request-parsing";
import type { AssistantService, AssistantUser } from "./assistant.service";

/*
 * Every route needs `useAi`. Sending a message is the only one that can spend
 * money, and it is a POST: a GET never reaches the provider, so a prefetching
 * browser, a link preview or a page refresh cannot cost anything. Confirming a
 * proposed change is free, because it makes no provider call.
 */

const KEEP_ALIVE_MS = 15_000;

const userOf = (request: FastifyRequest): AssistantUser => {
  const user = requireCapability(request, "useAi");
  return { id: user.id, role: user.role, displayName: user.displayName };
};

const readSendRequest = (raw: unknown): AssistantSendRequest => {
  const body = bodyOf(raw);
  return {
    text: typeof body["text"] === "string" ? body["text"] : "",
    ...(typeof body["conversationId"] === "string"
      ? { conversationId: body["conversationId"] }
      : {}),
    ...(body["images"] === undefined
      ? {}
      : { images: body["images"] as NonNullable<AssistantSendRequest["images"]> }),
  };
};

@Controller("assistant")
export class AssistantController {
  public constructor(
    @Inject(API_TOKENS.assistantService) private readonly assistant: AssistantService,
  ) {}

  @Get("conversations")
  public async conversations(
    @Req() request: FastifyRequest,
  ): Promise<AssistantConversationListResponse> {
    const user = userOf(request);
    return { conversations: await this.assistant.list(user.id) };
  }

  @Get("conversations/:id")
  public async conversation(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<AssistantConversationView> {
    return this.assistant.conversation(userOf(request).id, id);
  }

  @Delete("conversations/:id")
  @HttpCode(204)
  public async remove(@Req() request: FastifyRequest, @Param("id") id: string): Promise<void> {
    await this.assistant.remove(userOf(request).id, id);
  }

  @Post("actions/:id/confirm")
  @HttpCode(200)
  public async confirm(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<AssistantActionView> {
    return this.assistant.decide(userOf(request), id, "confirm");
  }

  @Post("actions/:id/cancel")
  @HttpCode(200)
  public async cancel(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<AssistantActionView> {
    return this.assistant.decide(userOf(request), id, "cancel");
  }

  /**
   * The one route that can spend. The reply is a stream of server-sent events:
   * the text as it is written, what the assistant looked up, any change it
   * proposes, and finally the stored message. Closing the connection stops the
   * provider call, which is how Stop works.
   */
  @Post("messages")
  public async send(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const user = userOf(request);
    // Validation and ownership are settled before the stream opens, so a
    // refusal is an ordinary error response the browser already knows how to read.
    const turn = await this.assistant.prepare(user, readSendRequest(rawBody));

    reply.hijack();
    const raw = reply.raw;
    // Hijacking skips Fastify's own header handling, so the security headers
    // its hooks already set (and the correlation id) are carried across by hand.
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) raw.setHeader(name, value);
    }
    raw.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      // Without this nginx holds the response back until it is complete, which
      // turns a streamed answer into a long wait followed by all of it at once.
      "x-accel-buffering": "no",
    });

    const controller = new AbortController();
    raw.on("close", () => {
      if (!raw.writableFinished) controller.abort();
    });
    // Reasoning models can think for a while before the first word, and a
    // proxy closes a connection that stays silent for a minute.
    const keepAlive = setInterval(() => {
      if (!raw.writableEnded) raw.write(": keep-alive\n\n");
    }, KEEP_ALIVE_MS);

    const emit = (event: AssistantStreamEvent): void => {
      if (!raw.writableEnded && !raw.destroyed) raw.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    try {
      await this.assistant.run(turn, emit, controller.signal);
    } finally {
      clearInterval(keepAlive);
      if (!raw.writableEnded) raw.end();
    }
  }
}
