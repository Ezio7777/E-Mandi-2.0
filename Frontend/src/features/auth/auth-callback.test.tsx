import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const h = vi.hoisted(() => ({ mutate: vi.fn(), fromCallback: vi.fn(), query: new URLSearchParams() }));

vi.mock("next/navigation", () => ({ useSearchParams: () => h.query }));
vi.mock("@/lib/supabase/client", () => ({ supabaseSessionFromCallback: h.fromCallback }));
vi.mock("@/services/auth", () => ({ useSupabaseBootstrap: () => ({ mutate: h.mutate, isPending: false, isError: false, error: null }) }));

import { ApiError } from "@/lib/api/errors";
import { AuthCallback } from "./auth-callback";

beforeEach(() => { h.mutate.mockReset(); h.fromCallback.mockReset(); h.query = new URLSearchParams(); });

describe("AuthCallback", () => {
  it("exchanges the code once and bootstraps with the role hint from the URL", async () => {
    h.query = new URLSearchParams("code=abc&role=farmer");
    h.fromCallback.mockResolvedValue({ accessToken: "SB", metaRole: "buyer", fullName: "Asha" });
    render(<AuthCallback />);
    await waitFor(() => expect(h.mutate).toHaveBeenCalledTimes(1));
    expect(h.fromCallback).toHaveBeenCalledWith("abc");
    expect(h.mutate.mock.calls[0]?.[0]).toEqual({ accessToken: "SB", role: "farmer", fullName: "Asha" }); // URL hint beats metadata
  });

  it("asks for a role only when the API answers role_required, then retries with the chosen role", async () => {
    h.fromCallback.mockResolvedValue({ accessToken: "SB" });
    h.mutate.mockImplementationOnce((_v, o) => o.onError(new ApiError(409, "Choose", "role_required")));
    render(<AuthCallback />);
    expect(await screen.findByText(/one last step/i)).toBeInTheDocument();
    const go = screen.getByRole("button", { name: /continue/i });
    expect(go).toBeDisabled();
    await userEvent.click(screen.getByRole("radio", { name: /buyer/i }));
    await userEvent.click(go);
    expect(h.mutate).toHaveBeenLastCalledWith({ accessToken: "SB", role: "buyer", fullName: undefined });
  });

  it("shows the failure and a way back when the link is invalid", async () => {
    h.fromCallback.mockRejectedValue(new ApiError(400, "This sign-in link has expired.", "link_expired"));
    render(<AuthCallback />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/expired/i);
    expect(screen.getByRole("link", { name: /back to log in/i })).toHaveAttribute("href", "/login");
    expect(h.mutate).not.toHaveBeenCalled();
  });
});
