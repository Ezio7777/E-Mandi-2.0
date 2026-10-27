"use client";
import { useEffect, useState } from "react";

/** Whole seconds left until `targetMs` (epoch ms); 0 when reached or when `targetMs` is null. Ticks once a second. */
export function useCountdown(targetMs: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!targetMs) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [targetMs]);
  return targetMs ? Math.max(0, Math.ceil((targetMs - now) / 1000)) : 0;
}
