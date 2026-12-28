import { describe, expect, it, vi } from "vitest";
import { chunkedIn } from "./chunkedIn";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `id-${i}`);

describe("chunkedIn", () => {
  it("never sends more than 200 ids in one request", async () => {
    // 865 customer ids in one .in() was rejected outright by the API.
    const sizes: number[] = [];
    await chunkedIn(ids(865), async (batch) => {
      sizes.push(batch.length);
      return { data: [], error: null };
    });
    expect(Math.max(...sizes)).toBeLessThanOrEqual(200);
    expect(sizes.reduce((a, c) => a + c, 0)).toBe(865);
  });

  it("returns every batch's rows concatenated", async () => {
    const rows = await chunkedIn<{ id: string }>(ids(450), async (batch) => ({
      data: batch.map((id) => ({ id })),
      error: null,
    }));
    expect(rows).toHaveLength(450);
  });

  it("warns instead of failing silently when a batch errors", async () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rows = await chunkedIn<{ id: string }>(ids(400), async (batch) =>
      batch[0] === "id-0"
        ? { data: null, error: { message: "Bad Request" } }
        : { data: batch.map((id) => ({ id })), error: null },
    );
    expect(rows).toHaveLength(200); // second batch survived
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("short-circuits on an empty list", async () => {
    const run = vi.fn();
    expect(await chunkedIn([], run)).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });
});
