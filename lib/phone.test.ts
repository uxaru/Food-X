import { describe, it, expect } from "vitest";
import { normalizeIndianMobile } from "./phone";

describe("normalizeIndianMobile", () => {
  it("keeps the last 10 digits when a country code is pasted", () => {
    // The exact bug: this used to store 9198765012 via slice(0, 10).
    expect(normalizeIndianMobile("919876501234")).toBe("9876501234");
    expect(normalizeIndianMobile("+91 98765 01234")).toBe("9876501234");
    expect(normalizeIndianMobile("+91-9876501234")).toBe("9876501234");
    expect(normalizeIndianMobile("0091 9876501234")).toBe("9876501234");
    expect(normalizeIndianMobile("09876501234")).toBe("9876501234");
  });

  it("passes a plain 10-digit mobile through untouched", () => {
    expect(normalizeIndianMobile("9876501234")).toBe("9876501234");
    expect(normalizeIndianMobile("9876 501 234")).toBe("9876501234");
  });

  it("rejects anything that is not a 10-digit mobile", () => {
    expect(normalizeIndianMobile("94445617")).toBeNull();   // too short
    expect(normalizeIndianMobile("987650123412")).toBeNull(); // too long, no 91 prefix
    expect(normalizeIndianMobile("1234567890")).toBeNull();   // must start 6-9
    expect(normalizeIndianMobile("")).toBeNull();
  });

  it("never silently invents a number by truncating the front", () => {
    // slice(0,10) would have returned "9198765012" here; we must not.
    expect(normalizeIndianMobile("919876501234")).not.toBe("9198765012");
  });
});
