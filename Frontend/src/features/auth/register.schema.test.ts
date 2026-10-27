import { describe, expect, it } from "vitest";
import { registerSchema } from "./auth.schema";

const ok = { role: "farmer", fullName: "Asha Rao", email: "a@b.co", password: "harvest2026" };
const msgs = (v: unknown) => { const r = registerSchema.safeParse(v); return r.success ? [] : r.error.issues.map((i) => i.message); };

describe("registerSchema (mirrors the backend contract)", () => {
  it("accepts a valid farmer and buyer; phone is optional", () => {
    expect(registerSchema.safeParse(ok).success).toBe(true);
    expect(registerSchema.safeParse({ ...ok, role: "buyer", phone: "9876543210" }).success).toBe(true);
    expect(registerSchema.safeParse({ ...ok, phone: "+919876543210" }).success).toBe(true);
    expect(registerSchema.safeParse({ ...ok, phone: "" }).success).toBe(true);
  });
  it("requires an explicit role and never allows ADMIN", () => {
    expect(msgs({ ...ok, role: undefined })).toContain("Choose Farmer or Buyer");
    expect(registerSchema.safeParse({ ...ok, role: "admin" }).success).toBe(false);
  });
  it("password: 8-128 chars with letters AND digits", () => {
    expect(msgs({ ...ok, password: "short1" })).toContain("Use at least 8 characters");
    expect(msgs({ ...ok, password: "onlyletters" })).toContain("Include at least one number");
    expect(msgs({ ...ok, password: "12345678" })).toContain("Include at least one letter");
    expect(msgs({ ...ok, password: `a1${"x".repeat(130)}` })).toContain("Use at most 128 characters");
  });
  it("validates name, email and phone", () => {
    expect(msgs({ ...ok, fullName: "   " })).toContain("Enter your full name");
    expect(msgs({ ...ok, email: "nope" })).toContain("Enter a valid email address");
    expect(msgs({ ...ok, phone: "12345" })).toContain("Enter a valid 10-digit Indian mobile number");
  });
});
