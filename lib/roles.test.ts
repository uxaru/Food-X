import { afterEach, describe, expect, it } from "vitest";
import { resolveAdmin, resolveRole } from "./roles";

const OWNER = "9000000001"; // made-up number

afterEach(() => {
  delete process.env.ADMIN_PHONES;
  delete process.env.RIDER_PHONES;
});

describe("resolveRole", () => {
  it("makes numbers in ADMIN_PHONES full admins", () => {
    process.env.ADMIN_PHONES = OWNER;
    expect(resolveRole(OWNER)).toBe("admin");
    expect(resolveAdmin(OWNER)).toMatchObject({ isAdmin: true, isFullAdmin: true });
  });

  it("gives nobody admin access when ADMIN_PHONES is missing", () => {
    expect(resolveRole(OWNER)).toBe("customer");
    expect(resolveAdmin(OWNER).isAdmin).toBe(false);
  });

  it("grants the owner every scope", () => {
    process.env.ADMIN_PHONES = OWNER;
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
