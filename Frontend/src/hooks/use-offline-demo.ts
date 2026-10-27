"use client";
import { useSyncExternalStore } from "react";
import { env } from "@/config/env";
import { subscribeOfflineDemo } from "@/config/offline-demo";

/**
 * True while the offline demo/tour is active (demo build, or demo session in this tab).
 * The server snapshot is the BUILD value, so a demo build renders identically on server and client, and a live build
 * hydrates as "not demo" and then flips after mount if this tab is in a demo session (no hydration mismatch).
 */
export function useOfflineDemo(): boolean {
  return useSyncExternalStore(subscribeOfflineDemo, () => env.demoMode, () => env.isDemoBuild);
}
