import { afterEach, describe, expect, it } from "vitest";
import { resolveAdmin, resolveRole } from "./roles";

const OWNER = "9999999999"; // placeholder super admin in lib/grants.ts

afterEach(() => {
  delete process.env.ADMIN_PHONES;
  delete process.env.RIDER_PHONES;
});

describe("resolveRole", () => {
  it("keeps the owner a full admin when ADMIN_PHONES is missing", () => {
    // The Hostinger env is set by hand and is not in git — losing it must not
    // lock the owner out of /admin.
    expect(resolveRole(OWNER)).toBe("admin");
    expect(resolveAdmin(OWNER)).toMatchObject({ isAdmin: true, isFullAdmin: true });
  });

  it("keeps the owner a full admin when ADMIN_PHONES lists someone else", () => {
    process.env.ADMIN_PHONES = "9000000001";
    expect(resolveRole(OWNER)).toBe("admin");
    expect(resolveAdmin(OWNER).isFullAdmin).toBe(true);
  });

  it("still honours ADMIN_PHONES for numbers added without a deploy", () => {
    process.env.ADMIN_PHONES = "9000000001";
    expect(resolveRole("9000000001")).toBe("admin");
    expect(resolveAdmin("9000000001").isFullAdmin).toBe(true);
  });

  it("grants the owner every scope", () => {
    const { grants } = resolveAdmin(OWNER);
    expect(grants).toEqual(
      expect.arrayContaining([
        "today",
        "items",
        "customers",
        "billing",
        "delivery_partners",
        "kitchen",
        "delivery",
      ]),
    );
  });

  it("treats a number nobody listed as a customer", () => {
    expect(resolveRole("9000000013")).toBe("customer");
    expect(resolveAdmin("9000000013")).toEqual({ isAdmin: false, isFullAdmin: false, grants: [] });
  });

  it("resolves riders from RIDER_PHONES and everyone else as a customer", () => {
    process.env.RIDER_PHONES = "9000000011";
    expect(resolveRole("9000000011")).toBe("rider");
    expect(resolveRole("9123456789")).toBe("customer");
    expect(resolveAdmin("9123456789")).toEqual({ isAdmin: false, isFullAdmin: false, grants: [] });
  });
});
