import { afterEach, describe, expect, it, vi } from "vitest";
import { warnOnce, resetWarnOnce } from "./warnOnce";

afterEach(() => {
  resetWarnOnce();
  vi.restoreAllMocks();
});

describe("warnOnce", () => {
  it("says it once no matter how many requests hit it", () => {
    // Production logged 68 identical "has 0027 been applied?" lines in an hour,
    // which is how a real error gets buried.
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (let i = 0; i < 68; i++) warnOnce("0027", "cash_handovers read failed");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("keeps different causes separate", () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    warnOnce("0027", "a");
    warnOnce("0028", "b");
    warnOnce("0027", "a again");
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
