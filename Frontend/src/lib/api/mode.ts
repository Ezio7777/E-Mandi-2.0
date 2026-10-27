import { env } from "@/config/env";
import { setOfflineDemoFlag } from "@/config/offline-demo";
import { clearLiveSession } from "./live-session";

/**
 * THE single seam that decides "offline demo vs live backend" for every request.
 *
 * Offline demo = every request is answered inside the browser by `lib/demo/handler` (the guided tour runs on this).
 * It is true when EITHER
 *   (a) the build is a demo build (no API URL / NEXT_PUBLIC_DEMO_MODE=true), OR
 *   (b) the user pressed a demo button in this tab (`enterOfflineDemo`), even if a live backend is configured and reachable.
 *
 * Absolute rule: while this is true there is ZERO dependency on a backend. Nothing here (or downstream) probes the API URL,
 * pings a health endpoint, or opens a socket, and the live client module is never imported. Starting a demo does not even
 * look at whether a backend exists. Enforced by `demo-entry.test.ts`, `offline-demo.isolation.test.ts`, `architecture.test.ts`.
 */
export const isOfflineDemo = (): boolean => env.demoMode;

/** Start an offline-demo session in this tab. Wipes any live tokens locally; never touches the network. No-op in a demo build. */
export function enterOfflineDemo(): void {
  if (env.isDemoBuild) return;
  clearLiveSession();
  setOfflineDemoFlag(true);
}

/** Leave the offline demo and return the tab to live mode. No-op in a demo build (there is no live mode to return to). */
export function leaveOfflineDemo(): void {
  if (env.isDemoBuild) return;
  setOfflineDemoFlag(false);
}
