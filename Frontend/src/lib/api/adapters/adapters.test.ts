import { describe, expect, it } from "vitest";
import type { ListingOut, TokenResponse, UserOut } from "../emandi/generated/types.gen";
import { mapGrade, mapListingStatus, mapPage, toBackendRole, toUiListing, toUiRole, toUiSession, toUiUser } from "./index";

const user: UserOut = {
  id: "u1", email: "ravi@example.com", phone: null, fullName: "Ravi Kumar", role: "FARMER", isDemo: true,
  emailVerified: true, phoneVerified: false, createdAt: "2026-10-01T00:00:00Z", profile: { displayName: "Ravi", city: "Hosur", state: "Tamil Nadu" },
};
const listing: ListingOut = {
  id: "l1", farmer: { id: "f1", name: "Ravi" }, cropName: "Tomato", cropCategory: "VEGETABLE", description: null,
  quantityKg: 800, reservedKg: 300, availableKg: 500, basePrice: 28.5, suggestedPrice: 30, aiGrade: "A", gradeConfidence: 0.93,
  status: "ACTIVE", location: "Hosur", state: "Tamil Nadu", harvestDate: "2026-10-12", primaryImageUrl: "https://cdn/p.jpg", imageCount: 2, verifiedDocumentCount: 1,
  createdAt: "2026-10-10T00:00:00Z", updatedAt: "2026-10-11T00:00:00Z",
};

describe("roles", () => {
  it("round-trips", () => {
    for (const r of ["FARMER", "BUYER", "ADMIN"] as const) expect(toBackendRole(toUiRole(r))).toBe(r);
    expect(toUiRole("ADMIN")).toBe("admin");
  });
});

describe("user / session", () => {
  it("maps to the UI UserDto", () => {
    expect(toUiUser(user)).toEqual({ id: "u1", name: "Ravi", email: "ravi@example.com", phone: undefined, role: "farmer", isDemo: true, location: "Hosur, Tamil Nadu" });
  });
  it("falls back to fullName and never leaks tokens into the UI session", () => {
    const t: TokenResponse = { accessToken: "AT", refreshToken: "RT", expiresIn: 900, user: { ...user, profile: null } };
    const s = toUiSession(t);
    expect(s.user.name).toBe("Ravi Kumar");
    expect(JSON.stringify(s)).not.toMatch(/AT|RT|accessToken|refreshToken/);
  });
});

describe("grade + status", () => {
  it("clamps D to C but reports it, and flags ungraded", () => {
    expect(mapGrade("B")).toEqual({ ui: "B", raw: "B", graded: true, clamped: false });
    expect(mapGrade("D")).toEqual({ ui: "C", raw: "D", graded: true, clamped: true });
    expect(mapGrade(null)).toEqual({ ui: "C", raw: null, graded: false, clamped: false });
  });
  it("covers every backend listing status", () => {
    const all = ["DRAFT", "ANALYZING", "ACTIVE", "RESERVED", "SOLD", "ARCHIVED", "REVIEW_REQUIRED"] as const;
    expect(all.map(mapListingStatus)).toEqual(["draft", "pending_review", "active", "sold_out", "sold_out", "rejected", "pending_review"]);
  });
});

describe("listing", () => {
  it("buyer audience shows available stock; farmer audience shows total", () => {
    expect(toUiListing(listing, { audience: "buyer" }).quantityKg).toBe(500);
    expect(toUiListing(listing, { audience: "farmer" }).quantityKg).toBe(800);
  });
  it("maps names, price (rupees, untouched), image and preserves backend truth under `live`", () => {
    const l = toUiListing(listing, { audience: "buyer" });
    expect(l).toMatchObject({ id: "l1", crop: "Tomato", pricePerKg: 28.5, farmerName: "Ravi", grade: "A", status: "active", availableFrom: "2026-10-12" });
    expect(l.farmerVerified).toBeUndefined();
    expect(l.images).toEqual([{ id: "primary", objectKey: "", url: "https://cdn/p.jpg" }]);
    expect(l.live).toMatchObject({ status: "ACTIVE", rawGrade: "A", graded: true, gradeClamped: false, reservedKg: 300, availableKg: 500, totalKg: 800, verifiedDocumentCount: 1, suggestedPrice: 30 });
  });
  it("a D-grade, image-less draft stays honest in `live`", () => {
    const l = toUiListing({ ...listing, aiGrade: "D", status: "DRAFT", primaryImageUrl: null, harvestDate: null, imageCount: undefined }, { audience: "farmer" });
    expect(l.images).toEqual([]);
    expect(l.live).toMatchObject({ rawGrade: "D", gradeClamped: true, status: "DRAFT", imageCount: 0, harvestDate: null });
  });
});

describe("pages", () => {
  it("keeps the cursor and does not invent totals", () => {
    const p = mapPage({ items: [listing], nextCursor: "abc" }, (l) => l.id);
    expect(p).toEqual({ items: ["l1"], nextCursor: "abc" });
    expect(p).not.toHaveProperty("total");
  });
});
