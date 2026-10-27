import { describe, expect, it } from "vitest";
import { ApiError } from "./errors";

describe("ApiError (unified)", () => {
  it("keeps the original (status, message, code) signature used by the demo handler", () => {
    const e = new ApiError(404, "Listing not found");
    expect(e).toMatchObject({ status: 404, message: "Listing not found", code: undefined, requestId: null, retryAfterSeconds: null, isNotFound: true });
    expect(e.fieldErrors()).toEqual({});
  });
  it("exposes backend diagnostics and status helpers", () => {
    const e = new ApiError(409, "Only 40 kg available", "insufficient_stock", [{ field: "items.0.quantityKg", message: "Only 40 kg available" }, { nope: 1 }, null], { requestId: "r1", retryAfterSeconds: 3 });
    expect(e).toMatchObject({ isConflict: true, requestId: "r1", retryAfterSeconds: 3 });
    expect(e.fieldErrors()).toEqual({ "items.0.quantityKg": "Only 40 kg available" });
  });
});
