/**
 * Pins the availability-toggle fix.
 *
 * The bug: `setRiderAvailability` returned silently when the date had no menus,
 * the route answered `{ok: true}`, and the next `router.refresh()` replaced the
 * optimistic switch with the unchanged server value. To the admin the toggle
 * "switched itself back off" every time, with nothing logged and no error shown.
 *
 * `rider_day.menu_id` is NOT NULL (migration 0022), so a menu-less date has no
 * row to write — the only correct answer is to fail loudly. These tests exist
 * because the failure mode is invisible: a regression here would look exactly
 * like working software.
 *
 * This is the one place the suite mocks Supabase. Everything else tests pure
 * functions, but the defect lived entirely in how a query result was handled,
 * so there is nothing pure to exercise.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

const state: {
  menus: { id: string }[] | null;
  menuError: unknown;
  writeError: unknown;
  writes: { kind: "upsert" | "delete"; rows?: unknown }[];
} = { menus: [], menuError: null, writeError: null, writes: [] };

vi.mock("../supabase/server", () => ({
  supabaseAdmin: () => ({
    from(table: string) {
      if (table === "menus") {
        const q = {
          select: () => q,
          eq: () => Promise.resolve({ data: state.menus, error: state.menuError }),
        };
        return q;
      }
      // rider_day
      return {
        upsert: (rows: unknown) => {
          state.writes.push({ kind: "upsert", rows });
          return Promise.resolve({ error: state.writeError });
        },
        delete: () => {
          state.writes.push({ kind: "delete" });
          const q = {
            eq: () => q,
            in: () => Promise.resolve({ error: state.writeError }),
            then: (r: (v: { error: unknown }) => void) => r({ error: state.writeError }),
          };
          return q;
        },
      };
    },
  }),
}));

const { setRiderAvailability, NoMenusForDateError } = await import("./riders");

beforeEach(() => {
  state.menus = [{ id: "m1" }, { id: "m2" }];
  state.menuError = null;
  state.writeError = null;
  state.writes = [];
});

describe("setRiderAvailability — the roster toggle must never fail silently", () => {
  it("throws instead of no-opping when the date has no menu", async () => {
    state.menus = [];
    await expect(setRiderAvailability("r1", "2026-08-12", true)).rejects.toBeInstanceOf(
      NoMenusForDateError,
    );
    // The decisive assertion: it must not report success having written nothing.
    expect(state.writes).toHaveLength(0);
  });

  it("names the date in the message, so the admin knows which day to publish", async () => {
    state.menus = [];
    await expect(setRiderAvailability("r1", "2026-08-14", true)).rejects.toThrow("2026-08-14");
  });

  it("does not mistake a failed menu lookup for an empty day", async () => {
    state.menus = null;
    state.menuError = new Error("connection reset");
    // A transient error must surface as itself, not as "publish a menu first" —
    // the two need different fixes.
    await expect(setRiderAvailability("r1", "2026-08-13", true)).rejects.toThrow(
      "connection reset",
    );
  });

  it("propagates a rejected write rather than reporting success", async () => {
    state.writeError = new Error("permission denied for table rider_day");
    await expect(setRiderAvailability("r1", "2026-08-13", true)).rejects.toThrow(
      "permission denied",
    );
  });

  it("writes one row per menu on the date when it can persist", async () => {
    await setRiderAvailability("r1", "2026-08-13", true);
    expect(state.writes).toEqual([
      {
        kind: "upsert",
        rows: [
          { rider_id: "r1", menu_id: "m1", date: "2026-08-13" },
          { rider_id: "r1", menu_id: "m2", date: "2026-08-13" },
        ],
      },
    ]);
  });
});
