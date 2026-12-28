import { describe, it, expect } from "vitest";
import { deliveryCode } from "./deliveryCode";

describe("deliveryCode", () => {
  it("uses first three letters of rider name + last three of pincode", () => {
    expect(deliveryCode("Rajesh", "600045")).toBe("FX-RAJ-045");
  });

  it("uppercases and ignores non-letters in name", () => {
    expect(deliveryCode("M. Sundar", "600045")).toBe("FX-MSU-045");
  });

  it("falls back to ??? when rider missing", () => {
    expect(deliveryCode(null, "600045")).toBe("FX-???-045");
    expect(deliveryCode("", "600045")).toBe("FX-???-045");
    expect(deliveryCode("123", "600045")).toBe("FX-???-045");
  });

  it("falls back to 000 when pincode missing", () => {
    expect(deliveryCode("Rajesh", null)).toBe("FX-RAJ-000");
    expect(deliveryCode("Rajesh", "")).toBe("FX-RAJ-000");
  });

  it("handles short pincodes", () => {
    expect(deliveryCode("Rajesh", "45")).toBe("FX-RAJ-45");
  });
});
