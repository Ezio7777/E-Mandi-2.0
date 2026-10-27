import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { applyFieldErrors, describeAuthError, formatWait } from "./auth-errors";

describe("describeAuthError", () => {
  it("passes server messages through (they are written for the UI)", () => {
    expect(describeAuthError(new ApiError(401, "Invalid credentials", "unauthorized"))).toBe("Invalid credentials");
    expect(describeAuthError(new ApiError(401, "Invalid or expired code", "otp_invalid"))).toBe("Invalid or expired code");
  });
  it("explains throttling with Retry-After", () => {
    expect(describeAuthError(new ApiError(429, "rate", "rate_limited", [], { retryAfterSeconds: 45 }))).toMatch(/45 seconds/);
    expect(describeAuthError(new ApiError(429, "rate", "rate_limited", [], { retryAfterSeconds: 600 }))).toMatch(/10 minutes/);
    expect(describeAuthError(new ApiError(429, "rate"))).toMatch(/a few minutes/);
  });
  it("friendly copy for duplicate email, server faults and unknown errors", () => {
    expect(describeAuthError(new ApiError(409, "x", "conflict"))).toMatch(/already exists/);
    expect(describeAuthError(new ApiError(503, "boom"))).toMatch(/our side/);
    expect(describeAuthError(new Error("weird"))).toMatch(/Something went wrong/);
  });
  it("formatWait", () => { expect(formatWait(0)).toBe("a few minutes"); expect(formatWait(89)).toBe("89 seconds"); expect(formatWait(90)).toBe("2 minutes"); });
});

describe("applyFieldErrors", () => {
  it("maps 422 details onto rendered fields only (incl. nested paths) and reports whether it did", () => {
    const set = vi.fn();
    const e = new ApiError(422, "bad", "validation_error", [{ field: "body.password", message: "Password needs a digit" }, { field: "unknown", message: "x" }]);
    expect(applyFieldErrors(e, ["email", "password"] as const, set)).toBe(true);
    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith("password", { type: "server", message: "Password needs a digit" });
    expect(applyFieldErrors(new Error("x"), ["email"] as const, set)).toBe(false);
  });
});
