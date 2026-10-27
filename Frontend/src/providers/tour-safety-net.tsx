"use client";
import { useEffect } from "react";
import { isOfflineDemo } from "@/lib/api/mode";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import { tourReset } from "@/store/slices/tour.slice";

/**
 * Defence in depth for "the tour never runs over live data": if a tour is ever active while the app is NOT in
 * offline-demo mode, stop it. (The launcher is already hidden outside a demo; this catches anything else.)
 */
export function TourSafetyNet() {
  const dispatch = useAppDispatch();
  const activeTour = useAppSelector((s) => s.tour.activeTour);
  useEffect(() => { if (activeTour && !isOfflineDemo()) dispatch(tourReset()); }, [activeTour, dispatch]);
  return null;
}
