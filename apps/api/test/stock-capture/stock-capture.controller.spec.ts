import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";
import { describe, expect, it, vi } from "vitest";

import { attachSession } from "../../src/auth/request-context";

import type { Body } from "../../src/inventory/request-parsing";
import {
  StockCaptureController,
  readDeclaredImages,
  readPhotoCount,
  readSelection,
  readUploadedImageIds,
} from "../../src/stock-capture/stock-capture.controller";

const bodyOf = (value: Record<string, unknown>): Body => value;

const requestFor = (role: "Admin" | "Engineer" | "Office"): FastifyRequest => {
  const request = {} as FastifyRequest;
  attachSession(request, {
    user: {
      id: "11111111-1111-4111-8111-111111111111",
      username: role.toLowerCase(),
      email: null,
      displayName: role,
      role,
      profilePhotoUrl: null,
      mustChangePassword: false,
    },
    issuedAt: "2026-08-23T09:00:00.000Z",
    expiresAt: "2026-08-23T21:00:00.000Z",
  });
  return request;
};

describe("the press that queues photograph reading", () => {
  const sessionId = "22222222-2222-4222-8222-222222222222";

  // This press spends money, so it is checked against the AI capability itself.
  it("is refused to a role without the AI capability, before any work is queued", async () => {
    const completeUploads = vi.fn();
    const controller = new StockCaptureController({ completeUploads } as never);

    await expect(controller.completeUploads(requestFor("Engineer"), sessionId, {})).rejects.toThrow(
      ApplicationFailureException,
    );
    expect(completeUploads).not.toHaveBeenCalled();
  });

  it("queues the work for a role that may use AI", async () => {
    const completeUploads = vi.fn().mockResolvedValue({ id: sessionId });
    const controller = new StockCaptureController({ completeUploads } as never);

    await controller.completeUploads(requestFor("Office"), sessionId, {});
    expect(completeUploads).toHaveBeenCalledOnce();
  });
});

describe("reading a declared photo count", () => {
  it("accepts every count between one and the maximum", () => {
    for (const photoCount of [1, 5]) {
      expect(readPhotoCount(bodyOf({ photoCount }))).toBe(photoCount);
    }
  });

  it("allows a zero-photo session only for a manual receipt", () => {
    expect(readPhotoCount(bodyOf({ manual: true, photoCount: 0 }))).toBe(0);
    expect(() => readPhotoCount(bodyOf({ manual: true, photoCount: 1 }))).toThrow(
      ApplicationFailureException,
    );
  });

  it.each([-1, 0, 6, 1.5, "3", null, undefined])("refuses %j", (photoCount) => {
    expect(() => readPhotoCount(bodyOf({ photoCount }))).toThrow(ApplicationFailureException);
  });
});

const validImage = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  ordinal: 1,
  mediaType: "image/jpeg",
  byteLength: 500_000,
  sha256: "a".repeat(64),
  width: 1_600,
  height: 1_200,
  ...over,
});

describe("reading declared image uploads", () => {
  it("reads a well-formed declaration through", () => {
    expect(readDeclaredImages(bodyOf({ images: [validImage()] }))).toEqual([
      {
        ordinal: 1,
        mediaType: "image/jpeg",
        byteLength: 500_000,
        sha256: "a".repeat(64),
        width: 1_600,
        height: 1_200,
      },
    ]);
  });

  it("accepts webp as well as jpeg", () => {
    expect(
      readDeclaredImages(bodyOf({ images: [validImage({ mediaType: "image/webp" })] }))[0]
        ?.mediaType,
    ).toBe("image/webp");
  });

  it("returns nothing when no images were declared", () => {
    expect(readDeclaredImages(bodyOf({}))).toEqual([]);
  });

  it("refuses a media type the pipeline cannot decode", () => {
    expect(() =>
      readDeclaredImages(bodyOf({ images: [validImage({ mediaType: "image/gif" })] })),
    ).toThrow(ApplicationFailureException);
  });

  it("refuses a declaration missing a required field", () => {
    for (const field of ["ordinal", "byteLength", "sha256", "width", "height"]) {
      expect(() =>
        readDeclaredImages(bodyOf({ images: [validImage({ [field]: undefined })] })),
      ).toThrow(ApplicationFailureException);
    }
  });

  it("refuses an entry that is not an object", () => {
    expect(() => readDeclaredImages(bodyOf({ images: ["not an image"] }))).toThrow(
      ApplicationFailureException,
    );
  });
});

const uuid = "11111111-1111-4111-8111-111111111111";
const otherUuid = "22222222-2222-4222-8222-222222222222";

describe("reading the photographs a browser says it sent", () => {
  it("keeps the ids it was given", () => {
    expect(readUploadedImageIds(bodyOf({ uploadedImageIds: ["one", "two"] }))).toEqual([
      "one",
      "two",
    ]);
  });

  /* Every caller before this field was read sent no body at all, and an
   * empty list is how the service recognises that and skips the check. */
  it("reads an absent field as nothing reported", () => {
    expect(readUploadedImageIds(bodyOf({}))).toEqual([]);
  });

  it("drops entries that are not ids", () => {
    expect(readUploadedImageIds(bodyOf({ uploadedImageIds: ["one", 2, null] }))).toEqual(["one"]);
  });

  it("refuses more than a session could ever hold", () => {
    expect(() =>
      readUploadedImageIds(bodyOf({ uploadedImageIds: Array.from({ length: 9 }, () => "id") })),
    ).toThrow(ApplicationFailureException);
  });
});

describe("reading a commit selection", () => {
  it("reads an ExistingItem selection, with or without a candidate", () => {
    expect(
      readSelection(
        bodyOf({ selection: { kind: "ExistingItem", itemId: uuid, candidateId: null } }),
      ),
    ).toEqual({ kind: "ExistingItem", itemId: uuid, candidateId: null });

    expect(
      readSelection(
        bodyOf({ selection: { kind: "ExistingItem", itemId: uuid, candidateId: otherUuid } }),
      ),
    ).toEqual({ kind: "ExistingItem", itemId: uuid, candidateId: otherUuid });
  });

  it("reads a NewItem selection, defaulting absent optional fields to null", () => {
    expect(
      readSelection(bodyOf({ selection: { kind: "NewItem", name: "Widget", unit: "ea" } })),
    ).toEqual({
      kind: "NewItem",
      candidateId: null,
      reference: null,
      name: "Widget",
      unit: "ea",
      barcode: null,
      partNumber: null,
    });
  });

  it("reads every NewItem field when supplied", () => {
    expect(
      readSelection(
        bodyOf({
          selection: {
            kind: "NewItem",
            candidateId: otherUuid,
            reference: "ITM-9999",
            name: "Widget",
            unit: "ea",
            barcode: "5012345678900",
            partNumber: "RS-1234A",
          },
        }),
      ),
    ).toEqual({
      kind: "NewItem",
      candidateId: otherUuid,
      reference: "ITM-9999",
      name: "Widget",
      unit: "ea",
      barcode: "5012345678900",
      partNumber: "RS-1234A",
    });
  });

  it("refuses a NewItem selection missing a required field", () => {
    expect(() => readSelection(bodyOf({ selection: { kind: "NewItem", unit: "ea" } }))).toThrow(
      ApplicationFailureException,
    );
    expect(() => readSelection(bodyOf({ selection: { kind: "NewItem", name: "Widget" } }))).toThrow(
      ApplicationFailureException,
    );
  });

  it("refuses an ExistingItem selection missing its item id", () => {
    expect(() =>
      readSelection(bodyOf({ selection: { kind: "ExistingItem", candidateId: null } })),
    ).toThrow(ApplicationFailureException);
  });

  it.each([undefined, null, "ExistingItem", 42, { kind: "Unknown" }])(
    "refuses a malformed selection %j",
    (selection) => {
      expect(() => readSelection(bodyOf({ selection }))).toThrow(ApplicationFailureException);
    },
  );
});
