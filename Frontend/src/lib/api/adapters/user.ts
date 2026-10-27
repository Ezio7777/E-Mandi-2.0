import type { TokenResponse, UserOut } from "../emandi/generated/types.gen";
import type { AuthSessionDto, UserDto } from "@/types";
import { toUiRole } from "./primitives";

export function toUiUser(u: UserOut): UserDto {
  const place = [u.profile?.city, u.profile?.state].filter((p): p is string => Boolean(p)).join(", ");
  return {
    id: u.id,
    name: u.profile?.displayName || u.fullName,
    email: u.email ?? undefined,
    phone: u.phone ?? undefined,
    role: toUiRole(u.role),
    isDemo: u.isDemo,
    location: place || undefined,
  };
}

/** Deliberately drops `accessToken`/`refreshToken`: the emandi client's token storage owns them; the UI must never hold tokens. */
export const toUiSession = (t: TokenResponse): AuthSessionDto => ({ user: toUiUser(t.user) });
