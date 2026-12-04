import { roleHasCapability, type UserRole } from "@stockcontrol/contracts";
import { describe, expect, it } from "vitest";

import type { McpConfiguration } from "../../src/integrations/mcp/mcp-configuration";
import {
  findToolSpec,
  mcpToolDefinitions,
  toolSpecs,
  ToolValidationError,
  type ToolSpec,
} from "../../src/integrations/mcp/mcp-tool-catalogue";
import { MCP_SCOPES } from "../../src/integrations/mcp/oauth.service";

const everything = {
  enabled: true,
  readToolsEnabled: true,
  writeToolsEnabled: true,
} as McpConfiguration;

const specFor = (name: string): ToolSpec => {
  const spec = findToolSpec(name);
  if (spec === undefined) throw new Error(`No tool named ${name}.`);
  return spec;
};

const writeExtras = { actionSummary: "why", idempotencyKey: "key-1" };
const ITEM = "0f1e2d3c-4b5a-4968-8776-655443332211";
const OTHER = "1a2b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d";

describe("the MCP tool catalogue", () => {
  it("publishes an input and output schema for every enabled tool", () => {
    const definitions = mcpToolDefinitions(everything, true);

    expect(definitions).toHaveLength(toolSpecs.length);
    expect(definitions.every((definition) => definition.outputSchema.type === "object")).toBe(true);
    expect(definitions.every((definition) => definition.inputSchema.type === "object")).toBe(true);
    expect(definitions.every((definition) => definition.description.length > 20)).toBe(true);
  });

  it("exposes queue tools only when capture is enabled, and limits saving to a stock-write scope", () => {
    const list = "list_receipt_reviews";
    const save = "suggest_receipt_details";
    expect(mcpToolDefinitions(everything, false).map(({ name }) => name)).not.toContain(list);
    expect(
      mcpToolDefinitions({ ...everything, writeToolsEnabled: false }, true).map(({ name }) => name),
    ).not.toContain(save);
    expect(specFor(list).scopes).toEqual(["stock:read"]);
    expect(specFor(save).scopes).toEqual(["stock:write"]);
    expect(roleHasCapability("Engineer", specFor(save).capability)).toBe(false);
  });

  it("accepts only draft fields and one suggestion per receipt", () => {
    const spec = specFor("suggest_receipt_details");
    const draft = { sessionId: ITEM, suggestion: { partNumber: "CC22" } };
    expect(spec.validate({ ...writeExtras, drafts: [draft] })["drafts"]).toEqual([draft]);
    expect(() => spec.validate({ ...writeExtras, drafts: [draft, draft] })).toThrow(
      ToolValidationError,
    );
    expect(() =>
      spec.validate({
        ...writeExtras,
        drafts: [{ ...draft, suggestion: { name: "Coupling", quantity: "10" } }],
      }),
    ).toThrow(ToolValidationError);
    expect(() =>
      spec.validate({
        ...writeExtras,
        drafts: [{ ...draft, suggestion: { candidateId: OTHER, name: "Coupling" } }],
      }),
    ).toThrow(ToolValidationError);
  });

  it("names every tool once", () => {
    expect(new Set(toolSpecs.map((tool) => tool.name)).size).toBe(toolSpecs.length);
  });

  it("only asks for scopes the OAuth server can actually grant", () => {
    for (const tool of toolSpecs) {
      for (const scope of tool.scopes) {
        expect(MCP_SCOPES).toContain(scope);
      }
    }
  });

  /*
   * A read tool that a role cannot reach is dead weight in the catalogue, and a
   * write tool an Engineer could reach through a scope alone would put the
   * permission model in two places. Both are caught here rather than in review.
   */
  it("gives every tool a capability some role holds", () => {
    const roles: readonly UserRole[] = ["Engineer", "Office", "Admin"];

    for (const tool of toolSpecs) {
      expect(roles.some((role) => roleHasCapability(role, tool.capability))).toBe(true);
    }
  });

  it("hides write tools when only read tools are enabled", () => {
    const definitions = mcpToolDefinitions({ ...everything, writeToolsEnabled: false });

    expect(
      definitions.every((definition) => definition.annotations?.["readOnlyHint"] === true),
    ).toBe(true);
    expect(definitions.map((definition) => definition.name)).not.toContain("receive_stock");
  });

  it("marks the one tool that erases something as destructive", () => {
    const destructive = mcpToolDefinitions(everything).filter(
      (definition) => definition.annotations?.["destructiveHint"] === true,
    );

    expect(destructive.map((definition) => definition.name)).toEqual(["delete_location"]);
  });

  it("demands a summary and an idempotency key from every write", () => {
    for (const tool of toolSpecs.filter((candidate) => candidate.operation === "write")) {
      expect(tool.inputSchema["required"]).toEqual(
        expect.arrayContaining(["actionSummary", "idempotencyKey"]),
      );
    }
  });

  it("refuses a write with no idempotency key", () => {
    expect(() => specFor("archive_item").validate({ itemId: ITEM, actionSummary: "why" })).toThrow(
      ToolValidationError,
    );
  });

  it("accepts a counted quantity of zero, which every other quantity refuses", () => {
    const validated = specFor("adjust_stock").validate({
      itemId: ITEM,
      locationId: OTHER,
      countedQuantity: "0",
      reason: "Shelf was empty",
      ...writeExtras,
    });

    expect(validated["countedQuantity"]).toBe("0");
    expect(() =>
      specFor("receive_stock").validate({
        itemId: ITEM,
        locationId: OTHER,
        quantity: "0",
        ...writeExtras,
      }),
    ).toThrow(ToolValidationError);
  });

  /* Clearing a barcode is a null, not an omission: the two mean different things. */
  it("keeps a null apart from an absent field when editing an item", () => {
    const cleared = specFor("update_item").validate({
      itemId: ITEM,
      barcode: null,
      ...writeExtras,
    });

    expect(cleared["barcode"]).toBeNull();
    expect(cleared).not.toHaveProperty("partNumber");
  });

  it("refuses a role that is not one of the three", () => {
    expect(() =>
      specFor("update_user").validate({ userId: ITEM, role: "Superuser", ...writeExtras }),
    ).toThrow(ToolValidationError);
    expect(
      specFor("update_user").validate({ userId: ITEM, role: "Office", ...writeExtras })["role"],
    ).toBe("Office");
  });

  it("refuses an identifier that is not a UUID", () => {
    expect(() => specFor("get_item").validate({ itemId: "ITEM-1" })).toThrow(ToolValidationError);
  });

  it("bounds every page it will serve", () => {
    expect(() => specFor("search_items").validate({ limit: 1000 })).toThrow(ToolValidationError);
    expect(specFor("search_items").validate({})).toEqual({
      search: undefined,
      limit: 50,
      offset: 0,
    });
  });

  it("records malformed arguments for the audit trail without validating them", () => {
    expect(specFor("search_items").project({ search: 42, limit: "many" })).toEqual({
      search: undefined,
      limit: "many",
      offset: undefined,
    });
  });

  it("refuses an item photo that is not png or jpeg", () => {
    expect(() =>
      specFor("upload_item_photo").validate({
        itemId: ITEM,
        originalFileName: "cover.gif",
        mediaType: "image/gif",
        contentBase64: "AAAA",
        ...writeExtras,
      }),
    ).toThrow(ToolValidationError);
  });

  /*
   * A multi-megabyte image has no place in an insert-only audit log — the
   * Received record still has to exist (this file's rule that a projector
   * must never make an invocation vanish), but it carries the byte count,
   * never the bytes.
   */
  it("never writes an uploaded photo's bytes into the audit trail", () => {
    const projected = specFor("upload_item_photo").project({
      itemId: ITEM,
      originalFileName: "cover.png",
      mediaType: "image/png",
      contentBase64: "AAAABBBB",
    });

    expect(projected).not.toHaveProperty("contentBase64");
    expect(projected["contentBase64Length"]).toBe(8);
  });

  it("never asks create_user for a password", () => {
    expect(specFor("create_user").inputSchema["properties"]).not.toHaveProperty("password");
    expect(
      specFor("create_user").validate({
        username: "newuser",
        displayName: "New User",
        role: "Engineer",
        ...writeExtras,
      }),
    ).not.toHaveProperty("password");
  });

  it("scopes list_mcp_activity to no wider than its own outcome and operation enums", () => {
    expect(() => specFor("list_mcp_activity").validate({ outcome: "Cancelled" })).toThrow(
      ToolValidationError,
    );
    expect(() => specFor("list_mcp_activity").validate({ operation: "delete" })).toThrow(
      ToolValidationError,
    );
    expect(specFor("list_mcp_activity").inputSchema["properties"]).not.toHaveProperty("userId");
  });
});
