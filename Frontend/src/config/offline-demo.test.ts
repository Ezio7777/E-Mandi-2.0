import { beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => { window.sessionStorage.clear(); vi.restoreAllMocks(); vi.resetModules(); });
const load = () => import("./offline-demo");

describe("offline-demo session flag", () => {
  it("is off by default and does not depend on anything but its own switch", async () => {
    const f = await load();
    expect(f.readOfflineDemoFlag()).toBe(false);
  });
  it("turns on/off, persists per tab across a reload (module re-import), and notifies subscribers", async () => {
    let f = await load();
    const seen = vi.fn();
    const off = f.subscribeOfflineDemo(seen);
    f.setOfflineDemoFlag(true);
    expect(f.readOfflineDemoFlag()).toBe(true);
    expect(seen).toHaveBeenCalledTimes(1);
    off();
    vi.resetModules();
    f = await load(); // "reload": fresh module state, same sessionStorage
    expect(f.readOfflineDemoFlag()).toBe(true);
    f.setOfflineDemoFlag(false);
    expect(f.readOfflineDemoFlag()).toBe(false);
    expect(window.sessionStorage.length).toBe(0);
  });
  it("never uses localStorage (a closed tab ends the demo session)", async () => {
    const f = await load();
    f.setOfflineDemoFlag(true);
    expect(window.localStorage.getItem("emandi.offlineDemo")).toBeNull();
  });
  it("keeps working in memory when storage is blocked", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
    const f = await load();
    f.setOfflineDemoFlag(true);
    expect(f.readOfflineDemoFlag()).toBe(true);
  });
});
