import { describe, expect, it, vi } from "vitest";

import { readInvoiceFile } from "./invoice-format";

describe("preparing an invoice file for upload", () => {
  /*
   * Why this exists: a phone photograph carries where and when it was taken. The
   * upload must be the redrawn picture, never the file as the camera made it.
   */
  it("sends a photograph as the redrawn picture, not the original bytes", async () => {
    const original = new File(["original with GPS"], "invoice.png", { type: "image/png" });
    const prepare = vi.fn(() => Promise.resolve(new Blob(["redrawn"], { type: "image/jpeg" })));

    const upload = await readInvoiceFile(original, prepare);

    expect(prepare).toHaveBeenCalledWith(original);
    expect(upload).toEqual({
      originalFileName: "invoice.png",
      mediaType: "image/jpeg",
      contentBase64: btoa("redrawn"),
    });
  });

  it("sends a PDF as it is, and never tries to redraw it", async () => {
    const prepare = vi.fn();
    const upload = await readInvoiceFile(
      new File(["%PDF-1.4 %%EOF"], "invoice.pdf", { type: "application/pdf" }),
      prepare,
    );

    expect(prepare).not.toHaveBeenCalled();
    expect(upload).toMatchObject({
      mediaType: "application/pdf",
      contentBase64: btoa("%PDF-1.4 %%EOF"),
    });
  });

  it("turns away other types, empty files and files over the limit", async () => {
    await expect(readInvoiceFile(new File(["x"], "a.txt", { type: "text/plain" }))).rejects.toThrow(
      "Choose a photo",
    );
    await expect(
      readInvoiceFile(new File([], "a.pdf", { type: "application/pdf" })),
    ).rejects.toThrow("no bigger than 10 MB");
  });

  it("refuses a photograph that is still too large once redrawn", async () => {
    const big = { size: 11 * 1024 * 1024 } as Blob;
    await expect(
      readInvoiceFile(new File(["x"], "a.jpg", { type: "image/jpeg" }), () => Promise.resolve(big)),
    ).rejects.toThrow("still too large");
  });
});
