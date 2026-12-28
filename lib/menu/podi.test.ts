import { describe, expect, it } from "vitest";
import { defaultPodiDishes, orderPodisLast, podiRank } from "./podi";

const name = (d: { name: string }) => d.name;

describe("podiRank", () => {
  it("matches the three pinned podis however the catalogue spells them", () => {
    expect(podiRank("Idli podi 250g")).toBe(0);
    expect(podiRank("Idly Podi 250gm")).toBe(0);
    expect(podiRank("Sambar podi 250g")).toBe(1);
    expect(podiRank("Rasam podi 250G")).toBe(2);
    expect(podiRank("  rasam PODI 250 g ")).toBe(2);
  });

  it("leaves the 100g packs and other dishes alone", () => {
    expect(podiRank("Idli podi 100g")).toBe(-1);
    expect(podiRank("Rasam podi 100g")).toBe(-1);
    expect(podiRank("Sambar podi 100g")).toBe(-1);
    expect(podiRank("Extra Podi Idly")).toBe(-1);
    expect(podiRank("Paruppu podi 100gm")).toBe(-1);
    expect(podiRank("Curd rice")).toBe(-1);
    expect(podiRank(null)).toBe(-1);
  });
});

describe("orderPodisLast", () => {
  it("puts the podis last in fixed order and keeps everything else in place", () => {
    const items = [
      { name: "Rasam podi 250G" },
      { name: "Sambar rice" },
      { name: "Idli podi 100g" },
      { name: "Curd rice" },
      { name: "Sambar podi 250g" },
      { name: "Idly Podi 250gm" },
    ];
    expect(orderPodisLast(items, name).map(name)).toEqual([
      "Sambar rice",
      "Idli podi 100g",
      "Curd rice",
      "Idly Podi 250gm",
      "Sambar podi 250g",
      "Rasam podi 250G",
    ]);
  });

  it("returns a campaign without podis unchanged", () => {
    const items = [{ name: "B" }, { name: "A" }];
    expect(orderPodisLast(items, name)).toEqual(items);
  });
});

describe("defaultPodiDishes", () => {
  it("picks one dish per podi from the catalogue, in pinned order", () => {
    const catalogue = [
      { name: "Rasam podi 250G" },
      { name: "Rasam podi 100g" },
      { name: "Sambar podi 250g" },
      { name: "Idly Podi 250gm" },
      { name: "Idli podi 100g" },
    ];
    expect(defaultPodiDishes(catalogue, name).map(name)).toEqual([
      "Idly Podi 250gm",
      "Sambar podi 250g",
      "Rasam podi 250G",
    ]);
  });

  it("skips a podi the catalogue does not have", () => {
    expect(defaultPodiDishes([{ name: "Sambar podi 250g" }], name).map(name)).toEqual([
      "Sambar podi 250g",
    ]);
  });
});
