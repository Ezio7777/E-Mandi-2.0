"use client";
import { useEffect } from "react";
import { useEndOfflineDemo } from "@/services/auth";

/**
 * Mounted on the real login/register pages. If this tab was inside an offline-demo session (started on a live build),
 * it is ended here so the live forms below can never be answered by the demo handler. Renders nothing.
 * No-op in a demo build and when no demo session is active.
 */
export function EndOfflineDemoOnMount() {
  const end = useEndOfflineDemo();
  useEffect(() => { end(); }, [end]);
  return null;
}
