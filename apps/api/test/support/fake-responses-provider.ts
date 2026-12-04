import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/*
 * A stand-in for OpenAI's Responses API (`POST {base}/responses`), written
 * from the published reference rather than recorded from a live account: the
 * same request fields (`input`, `tools`, `stream`, `store`), the same
 * `function_call_output` items coming back, and a server-sent-event stream of
 * `response.created`, `response.output_item.added`, `response.output_text.delta`,
 * `response.function_call_arguments.done`, `response.output_item.done` and a
 * terminal `response.completed` carrying the whole response and its usage.
 *
 * What it cannot show is the model's judgement. A script decides what the
 * "model" does, so a test proves the application's side of the conversation
 * (tool results come back in, a proposal is not an action, a stop stops) and
 * says nothing about how a real model phrases an answer.
 */

export interface FakeToolCall {
  readonly name: string;
  readonly arguments: Readonly<Record<string, unknown>>;
}

export interface FakeTurn {
  readonly text?: string;
  readonly toolCalls?: readonly FakeToolCall[];
  readonly usage?: { readonly input: number; readonly output: number };
  /** Delay between streamed pieces, so a test can stop an answer part-way. */
  readonly pieceDelayMs?: number;
  /** Respond with this HTTP status and an error body instead of an answer. */
  readonly httpStatus?: number;
}

export interface FakeCall {
  readonly body: Record<string, unknown>;
  readonly input: readonly Record<string, unknown>[];
  readonly toolNames: readonly string[];
  /** The `output` of every function_call_output item so far, parsed. */
  readonly toolResults: readonly unknown[];
  readonly index: number;
}

export type FakeScript = (call: FakeCall) => FakeTurn | Promise<FakeTurn>;

export interface FakeProvider {
  readonly url: string;
  readonly calls: FakeCall[];
  close(): Promise<void>;
}

const readBody = async (request: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
};

const pieces = (text: string): string[] => text.match(/\S+\s*/gu) ?? [];

const buildResponse = (turn: FakeTurn, id: string): Record<string, unknown> => {
  const output: Record<string, unknown>[] = [];
  if (turn.text !== undefined) {
    output.push({
      type: "message",
      id: `msg_${id}`,
      status: "completed",
      role: "assistant",
      content: [{ type: "output_text", text: turn.text, annotations: [] }],
    });
  }
  (turn.toolCalls ?? []).forEach((call, index) => {
    output.push({
      type: "function_call",
      id: `fc_${id}_${String(index)}`,
      call_id: `call_${id}_${String(index)}`,
      name: call.name,
      arguments: JSON.stringify(call.arguments),
      status: "completed",
    });
  });
  const usage = turn.usage ?? { input: 900, output: 120 };
  return {
    id: `resp_${id}`,
    object: "response",
    status: "completed",
    output,
    usage: {
      input_tokens: usage.input,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: usage.output,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: usage.input + usage.output,
    },
  };
};

export const startFakeProvider = async (script: FakeScript): Promise<FakeProvider> => {
  const calls: FakeCall[] = [];
  const server: Server = createServer((request, response) => {
    void (async () => {
      if (request.method !== "POST" || !request.url?.endsWith("/responses")) {
        response.writeHead(404).end();
        return;
      }
      const body = JSON.parse(await readBody(request)) as Record<string, unknown>;
      const input = (body["input"] as Record<string, unknown>[] | undefined) ?? [];
      const tools = (body["tools"] as { name: string }[] | undefined) ?? [];
      const call: FakeCall = {
        body,
        input,
        toolNames: tools.map((tool) => tool.name),
        toolResults: input
          .filter((item) => item["type"] === "function_call_output")
          .map((item) => {
            try {
              return JSON.parse(item["output"] as string) as unknown;
            } catch {
              return item["output"];
            }
          }),
        index: calls.length,
      };
      calls.push(call);

      const turn = await script(call);
      if (turn.httpStatus !== undefined) {
        response
          .writeHead(turn.httpStatus, { "content-type": "application/json" })
          .end(JSON.stringify({ error: { message: "refused", code: "invalid_api_key" } }));
        return;
      }
      const id = `${String(call.index)}${Date.now().toString(36)}`;
      const final = buildResponse(turn, id);

      if (body["stream"] !== true) {
        response
          .writeHead(200, { "content-type": "application/json", "x-request-id": `req_${id}` })
          .end(JSON.stringify(final));
        return;
      }

      response.writeHead(200, {
        "content-type": "text/event-stream",
        "x-request-id": `req_${id}`,
      });
      let sequence = 0;
      const send = (event: Record<string, unknown>): void => {
        response.write(
          `event: ${String(event["type"])}\ndata: ${JSON.stringify({ ...event, sequence_number: sequence })}\n\n`,
        );
        sequence += 1;
      };
      send({ type: "response.created", response: { ...final, status: "in_progress", output: [] } });
      send({
        type: "response.in_progress",
        response: { ...final, status: "in_progress", output: [] },
      });
      const output = final["output"] as Record<string, unknown>[];
      for (const [outputIndex, item] of output.entries()) {
        send({
          type: "response.output_item.added",
          output_index: outputIndex,
          item: { ...item, status: "in_progress" },
        });
        if (item["type"] === "message") {
          send({
            type: "response.content_part.added",
            item_id: item["id"],
            output_index: outputIndex,
            content_index: 0,
            part: { type: "output_text", text: "", annotations: [] },
          });
          for (const piece of pieces(turn.text ?? "")) {
            send({
              type: "response.output_text.delta",
              item_id: item["id"],
              output_index: outputIndex,
              content_index: 0,
              delta: piece,
            });
            if (turn.pieceDelayMs !== undefined) {
              await new Promise((resolve) => setTimeout(resolve, turn.pieceDelayMs));
            }
          }
          send({
            type: "response.output_text.done",
            item_id: item["id"],
            output_index: outputIndex,
            content_index: 0,
            text: turn.text,
          });
        } else {
          send({
            type: "response.function_call_arguments.delta",
            item_id: item["id"],
            output_index: outputIndex,
            delta: item["arguments"],
          });
          send({
            type: "response.function_call_arguments.done",
            item_id: item["id"],
            output_index: outputIndex,
            name: item["name"],
            arguments: item["arguments"],
          });
        }
        send({ type: "response.output_item.done", output_index: outputIndex, item });
      }
      send({ type: "response.completed", response: final });
      response.end();
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}/v1`,
    calls,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
};
