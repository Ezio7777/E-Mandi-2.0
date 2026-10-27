import type { CropCategory, ListingOut, ListingStatus as BackendListingStatus, Grade as BackendGrade } from "../emandi/generated/types.gen";
import type { ListingDto } from "@/types";
import { mapGrade, mapListingStatus } from "./primitives";

/** Backend truth that the 5-status / A-C UI DTO cannot express. Live-only components read this. */
export interface LiveListingExt {
  status: BackendListingStatus;
  rawGrade: BackendGrade | null;
  graded: boolean;
  gradeClamped: boolean;
  gradeConfidence: number | null;
  suggestedPrice: number | null;
  cropCategory: CropCategory;
  totalKg: number;
  reservedKg: number;
  availableKg: number;
  imageCount: number;
  verifiedDocumentCount: number;
  farmerId: string;
  harvestDate: string | null;
  updatedAt: string;
}
export type LiveListing = ListingDto & { live: LiveListingExt };

/**
 * `audience` decides what the UI's single `quantityKg` means:
 *  - "buyer": availableKg (the backend rule: always show buyers what they can actually buy)
 *  - "farmer": total stock (reserved stock is shown separately via `live.reservedKg`)
 */
export function toUiListing(l: ListingOut, { audience }: { audience: "buyer" | "farmer" }): LiveListing {
  const g = mapGrade(l.aiGrade);
  return {
    id: l.id,
    crop: l.cropName,
    grade: g.ui,
    quantityKg: audience === "buyer" ? l.availableKg : l.quantityKg,
    pricePerKg: l.basePrice,
    location: l.location,
    farmerName: l.farmer.name,
    // `farmerVerified` is not provided by the backend (verifiedDocumentCount is about documents, not identity): left unset on purpose.
    images: l.primaryImageUrl ? [{ id: "primary", objectKey: "", url: l.primaryImageUrl }] : [],
    status: mapListingStatus(l.status),
    availableFrom: l.harvestDate ?? undefined,
    createdAt: l.createdAt,
    live: {
      status: l.status,
      rawGrade: g.raw,
      graded: g.graded,
      gradeClamped: g.clamped,
      gradeConfidence: l.gradeConfidence,
      suggestedPrice: l.suggestedPrice,
      cropCategory: l.cropCategory,
      totalKg: l.quantityKg,
      reservedKg: l.reservedKg,
      availableKg: l.availableKg,
      imageCount: l.imageCount ?? 0,
      verifiedDocumentCount: l.verifiedDocumentCount ?? 0,
      farmerId: l.farmer.id,
      harvestDate: l.harvestDate,
      updatedAt: l.updatedAt,
    },
  };
}
