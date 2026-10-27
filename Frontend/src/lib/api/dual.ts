import type { EMandiClient } from "./emandi/emandi-client"; // type-only: erased at build, loads nothing
import { isOfflineDemo } from "./mode";

/**
 * The demo router. Every migrated API function is written as ONE call to `dual`:
 *
 *   authApi.login = (email, password) => dual(
 *     () => api.post<AuthSessionDto>("/auth/login", { email, password }),   // offline-demo branch: frozen demo contract
 *     async (c) => toUiSession(await c.auth.login({ email, password })),    // live branch: emandi client + adapter
 *   );
 *
 * Offline demo: ONLY `demo()` runs. The live module is not imported, no client is constructed, no network is touched.
 * Live: the live module is loaded on first use and every error is normalised to the app's `ApiError`.
 */
export async function dual<T>(demo: () => Promise<T>, live: (client: EMandiClient) => Promise<T>): Promise<T> {
  if (isOfflineDemo()) return demo();
  const { getLiveClient, toAppError } = await import("./live");
  try {
    return await live(getLiveClient());
  } catch (e) {
    throw toAppError(e);
  }
}
