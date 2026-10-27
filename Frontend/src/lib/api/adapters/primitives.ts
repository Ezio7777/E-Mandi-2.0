import type { Grade as BackendGrade, ListingStatus as BackendListingStatus, UserRole } from "../emandi/generated/types.gen";
import type { Grade, ListingStatus, Role } from "@/types";

/*
 * Pure translation helpers between the backend contract (SCREAMING_SNAKE enums, cursor pages, A-D grades)
 * and the UI's existing DTO vocabulary. No I/O, no imports of the live client: safe anywhere.
 * Every lossy mapping keeps the raw backend value alongside, so live-only components can show the truth.
 */

export const toUiRole = (r: UserRole): Role => (r === "FARMER" ? "farmer" : r === "BUYER" ? "buyer" : "admin");
export const toBackendRole = (r: Role): UserRole => (r === "farmer" ? "FARMER" : r === "buyer" ? "BUYER" : "ADMIN");

/** Roles a person can pick when creating an account. ADMIN accounts cannot self-register. */
export type SignupRole = "farmer" | "buyer";
export const toSignupRole = (r: SignupRole): "FARMER" | "BUYER" => (r === "farmer" ? "FARMER" : "BUYER");

/** Cursor page. The backend has no `total`/`page`, so we do NOT fabricate the UI's `Paginated` shape. */
export interface LivePage<T> { items: T[]; nextCursor: string | null }
export const mapPage = <B, U>(page: { items: B[]; nextCursor: string | null }, map: (b: B) => U): LivePage<U> => ({
  items: page.items.map(map),
  nextCursor: page.nextCursor,
});

export interface GradeView {
  /** Fits the UI's A|B|C union. D is clamped to C; unknown/ungraded also reads "C". NEVER display this for live data without checking `graded`/`clamped`. */
  ui: Grade;
  raw: BackendGrade | null;
  graded: boolean;
  clamped: boolean;
}
export function mapGrade(g: BackendGrade | null | undefined): GradeView {
  if (!g) return { ui: "C", raw: null, graded: false, clamped: false };
  if (g === "D") return { ui: "C", raw: "D", graded: true, clamped: true };
  return { ui: g, raw: g, graded: true, clamped: false };
}

/**
 * Backend (7) → UI (5). Lossy by necessity; `live.status` always carries the raw value.
 *  ANALYZING/REVIEW_REQUIRED → pending_review   RESERVED/SOLD → sold_out (not purchasable)   ARCHIVED → rejected (admin reject lands here)
 */
export function mapListingStatus(s: BackendListingStatus): ListingStatus {
  switch (s) {
    case "DRAFT": return "draft";
    case "ANALYZING":
    case "REVIEW_REQUIRED": return "pending_review";
    case "ACTIVE": return "active";
    case "RESERVED":
    case "SOLD": return "sold_out";
    case "ARCHIVED": return "rejected";
  }
}
