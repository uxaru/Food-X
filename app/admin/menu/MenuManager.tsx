"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Link2, MessageCircle, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TimePicker } from "@/components/ui/time-picker";
import { formatMealLabel, formatTime12, rupee } from "@/lib/format";
import type { Dish, MealType, Menu } from "@/lib/db/types";
import { defaultPodiDishes, orderPodisLast } from "@/lib/menu/podi";

// price_override + is_chef_special are preserved through edit/save round-trips
// (no longer surfaced in the UI — price always comes from the dish master).
// stock_quantity is the total units orderable for this dish this campaign;
// "" = unlimited.
type DraftItem = {
  dish_id: string;
  price_override: string;
  is_chef_special: boolean;
  stock_quantity: string;
  // Preserved through edit/save so a live "sold out" toggle isn't reset when the
  // campaign is re-saved (replaceMenuItemsAndCombos deletes + re-inserts items).
  sold_out: boolean;
};
type DraftCombo = { label: string; price: string; includes: string[] };
type DraftMenu = {
  id?: string;
  meal_date: string;
  meal_type: MealType;
  title: string;
  cutoff_time: string;
  pickup_ready_at: string;
  pickup_until: string;
  items: DraftItem[];
  combos: DraftCombo[];
};

function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

const DEFAULT_CUTOFF: Record<MealType, string> = {
  lunch: "07:00",
  dinner: "16:00",
  festival: "18:00",
};

const DEFAULT_PICKUP_READY: Record<MealType, string> = {
  lunch: "10:00",
  dinner: "18:00",
  festival: "19:30",
};
const DEFAULT_PICKUP_UNTIL: Record<MealType, string> = {
  lunch: "14:00",
  dinner: "21:30",
  festival: "21:30",
};

/** A blank campaign: lunch times, and the three podis every campaign carries. */
function emptyDraft(dishes: Dish[]): DraftMenu {
  return {
    meal_date: todayISO(),
    meal_type: "lunch",
    title: "",
    cutoff_time: DEFAULT_CUTOFF.lunch,
    pickup_ready_at: DEFAULT_PICKUP_READY.lunch,
    pickup_until: DEFAULT_PICKUP_UNTIL.lunch,
    items: defaultPodiDishes(dishes, (d) => d.name).map((d) => ({
      dish_id: d.id,
      price_override: "",
      is_chef_special: false,
      stock_quantity: "",
      sold_out: false,
    })),
    combos: [],
  };
}

export function MenuManager({
  initialDishes,
  initialMenus,
}: {
  initialDishes: Dish[];
  initialMenus: Menu[];
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<DraftMenu>(() => emptyDraft(initialDishes));
  const [dishQuery, setDishQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [published, setPublished] = useState<{ slug: string; url: string } | null>(null);
  // Which panel is showing — the compose form or the recent-campaigns list.
  // A tab (all breakpoints) keeps the tall compose form and the campaign list
  // from stacking into one long scroll. Edit/Clone flip this back to "compose".
  const [activeTab, setActiveTab] = useState<"compose" | "recent">("compose");
  const publishedRef = useRef<HTMLDivElement | null>(null);

  const dishById = useMemo(
    () => Object.fromEntries(initialDishes.map((d) => [d.id, d] as const)),
    [initialDishes],
  );

  const filteredDishes = initialDishes.filter(
    (d) =>
      !dishQuery ||
      (d.name + " " + (d.description ?? "") + " " + d.category)
        .toLowerCase()
        .includes(dishQuery.toLowerCase()),
  );

  function resetDraft() {
    setDraft(emptyDraft(initialDishes));
    setPublished(null);
    setError(null);
  }

  function addDish(id: string) {
    if (draft.items.some((i) => i.dish_id === id)) return;
    // A new dish goes in above the podis, which always stay the last items.
    setDraft((d) => ({
      ...d,
      items: orderPodisLast(
        [
          ...d.items,
          { dish_id: id, price_override: "", is_chef_special: false, stock_quantity: "", sold_out: false },
        ],
        (it) => dishById[it.dish_id]?.name,
      ),
    }));
  }

  function removeItem(idx: number) {
    setDraft((d) => ({ ...d, items: d.items.filter((_, i) => i !== idx) }));
  }

  function addCombo() {
    setDraft((d) => ({
      ...d,
      combos: [...d.combos, { label: "With rice, papad, curd, pickle", price: "160", includes: [] }],
    }));
  }

  function updateCombo(idx: number, patch: Partial<DraftCombo>) {
    setDraft((d) => ({ ...d, combos: d.combos.map((c, i) => (i === idx ? { ...c, ...patch } : c)) }));
  }

  function removeCombo(idx: number) {
    setDraft((d) => ({ ...d, combos: d.combos.filter((_, i) => i !== idx) }));
  }

  async function saveDraft({ publish }: { publish: boolean }) {
    setSaving(true);
    setError(null);

    if (!draft.title.trim()) {
      setSaving(false);
      setError("Please give this campaign a title.");
      return;
    }
    if (draft.items.length === 0 && draft.combos.length === 0) {
      setSaving(false);
      setError("Add at least one dish or combo.");
      return;
    }

    const payload = {
      id: draft.id,
      meal_date: draft.meal_date,
      meal_type: draft.meal_type,
      title: draft.title.trim(),
      cutoff_time: draft.cutoff_time,
      pickup_ready_at: draft.pickup_ready_at || null,
      pickup_until: draft.pickup_until || null,
      items: draft.items.map((it) => ({
        dish_id: it.dish_id,
        price_override: it.price_override ? Number(it.price_override) : null,
        stock_quantity: it.stock_quantity.trim() === "" ? null : Number(it.stock_quantity),
        is_chef_special: it.is_chef_special,
        sold_out: it.sold_out,
      })),
      combos: draft.combos.map((c) => ({
        label: c.label.trim(),
        price: Number(c.price),
        includes: c.includes,
      })),
      publish,
    };
    const res = await fetch("/api/menus", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    setSaving(false);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error ?? "Could not save campaign.");
      return;
    }
    // Stamp the saved menu's id back on the draft so the form switches into
    // "Edit campaign" mode and subsequent saves update the same record
    // instead of accidentally creating a duplicate.
    if (body.menu?.id) {
      setDraft((d) => ({ ...d, id: body.menu.id }));
    }
    if (publish && body.menu) {
      setPublished({
        slug: body.menu.slug,
        url: `${window.location.origin}/l/${body.menu.slug}`,
      });
      // Pull the share-link card into view so the URL is impossible to miss
      // (it otherwise sits below the form on long screens).
      requestAnimationFrame(() => {
        publishedRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
    router.refresh();
  }

  async function deleteExisting(menu: Menu) {
    const label = `${formatMealLabel(menu.meal_type)} · ${menu.meal_date} · ${menu.title}`;
    if (!window.confirm(`Delete this campaign?\n\n${label}\n\nThis cannot be undone. Orders that reference it will block the delete.`)) {
      return;
    }
    setSaving(true);
    setError(null);
    const res = await fetch(`/api/menus/${menu.id}`, { method: "DELETE" });
    setSaving(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Could not delete campaign.");
      return;
    }
    // If we're editing this menu in the draft, reset to a fresh draft.
    if (draft.id === menu.id) resetDraft();
    router.refresh();
  }

  async function editExisting(menuId: string) {
    setSaving(true);
    setError(null);
    const res = await fetch(`/api/menus/${menuId}`);
    setSaving(false);
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.menu) {
      setError(body.error ?? "Could not load this campaign.");
      return;
    }
    const m = body.menu as {
      id: string;
      meal_date: string;
      meal_type: MealType;
      title: string;
      cutoff_time: string;
      pickup_ready_at: string | null;
      pickup_until: string | null;
      items: {
        dish_id: string;
        price_override: number | null;
        stock_quantity?: number | null;
        is_chef_special?: boolean;
        sold_out?: boolean;
      }[];
      combos: { label: string; price: number; includes: string[] }[];
    };
    setDraft({
      id: m.id,
      meal_date: m.meal_date,
      meal_type: m.meal_type,
      title: m.title,
      cutoff_time: m.cutoff_time.slice(0, 5),
      pickup_ready_at:
        m.pickup_ready_at?.slice(0, 5) ?? DEFAULT_PICKUP_READY[m.meal_type],
      pickup_until: m.pickup_until?.slice(0, 5) ?? DEFAULT_PICKUP_UNTIL[m.meal_type],
      items: m.items.map((it) => ({
        dish_id: it.dish_id,
        price_override: it.price_override != null ? String(it.price_override) : "",
        is_chef_special: it.is_chef_special ?? false,
        stock_quantity: it.stock_quantity != null ? String(it.stock_quantity) : "",
        sold_out: it.sold_out ?? false,
      })),
      combos: m.combos.map((c) => ({
        label: c.label,
        price: String(c.price),
        includes: c.includes,
      })),
    });
    setPublished(null);
    // Surface the populated form (the tab shows one panel at a time) + scroll up.
    setActiveTab("compose");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  async function cloneExisting(sourceId: string) {
    setSaving(true);
    setError(null);
    const res = await fetch(`/api/menus/${sourceId}/clone`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        meal_date: draft.meal_date,
        meal_type: draft.meal_type,
        title: draft.title || undefined,
        cutoff_time: draft.cutoff_time,
      }),
    });
    setSaving(false);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error ?? "Clone failed.");
      return;
    }
    const cloned = body.menu_detail as {
      id: string;
      meal_date: string;
      meal_type: MealType;
      title: string;
      cutoff_time: string;
      pickup_ready_at: string | null;
      pickup_until: string | null;
      items: {
        dish_id: string;
        price_override: number | null;
        stock_quantity?: number | null;
        is_chef_special?: boolean;
      }[];
      combos: { label: string; price: number; includes: string[] }[];
    };
    setDraft({
      id: cloned.id,
      meal_date: cloned.meal_date,
      meal_type: cloned.meal_type,
      title: cloned.title,
      cutoff_time: cloned.cutoff_time.slice(0, 5),
      pickup_ready_at:
        cloned.pickup_ready_at?.slice(0, 5) ?? DEFAULT_PICKUP_READY[cloned.meal_type],
      pickup_until: cloned.pickup_until?.slice(0, 5) ?? DEFAULT_PICKUP_UNTIL[cloned.meal_type],
      items: cloned.items.map((it) => ({
        dish_id: it.dish_id,
        price_override: it.price_override != null ? String(it.price_override) : "",
        is_chef_special: it.is_chef_special ?? false,
        stock_quantity: it.stock_quantity != null ? String(it.stock_quantity) : "",
        // A fresh clone starts fully available regardless of the source's state.
        sold_out: false,
      })),
      combos: cloned.combos.map((c) => ({
        label: c.label,
        price: String(c.price),
        includes: c.includes,
      })),
    });
    // Reveal the cloned draft in the form (the tab shows one panel at a time).
    setActiveTab("compose");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    router.refresh();
  }

  // A new campaign takes its meal's default times whenever the meal type
  // changes — picking Dinner must move a lunch 07:00 cutoff to 16:00, not keep
  // it. Editing an existing campaign never touches its saved times.
  useEffect(() => {
    if (!draft.id) {
      setDraft((d) => ({
        ...d,
        cutoff_time: DEFAULT_CUTOFF[d.meal_type],
        pickup_ready_at: DEFAULT_PICKUP_READY[d.meal_type],
        pickup_until: DEFAULT_PICKUP_UNTIL[d.meal_type],
      }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.meal_type]);

  return (
    <div className="space-y-4">
      {/* Tab switch — keeps the tall compose form and the campaign list from
          stacking into one long scroll; applies on every breakpoint. */}
      <div className="flex items-center gap-1 rounded-xl bg-muted/60 p-1">
        <TabButton
          label={draft.id ? "Edit campaign" : "Create new"}
          active={activeTab === "compose"}
          onClick={() => setActiveTab("compose")}
        />
        <TabButton
          label={`Campaigns (${initialMenus.length})`}
          active={activeTab === "recent"}
          onClick={() => setActiveTab("recent")}
        />
      </div>

      {/* ── Compose panel (full width, tab-gated) ── */}
      <div className={activeTab === "compose" ? "space-y-4 pb-24" : "hidden"}>
        <div className="rounded-xl border border-border bg-white p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold">
              {draft.id ? "Edit campaign" : "Compose new campaign"}
            </h2>
            {draft.id && (
              <button
                onClick={resetDraft}
                className="text-sm text-muted-foreground hover:text-foreground"
              >
                Start fresh
              </button>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Meal type">
              <select
                value={draft.meal_type}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, meal_type: e.target.value as MealType }))
                }
                className="h-11 w-full rounded-md border border-input bg-white px-3 capitalize"
              >
                <option value="lunch">Lunch</option>
                <option value="dinner">Dinner</option>
                <option value="festival">Festival Special</option>
              </select>
            </Field>
            <Field label="Date">
              <Input
                type="date"
                value={draft.meal_date}
                onChange={(e) => setDraft((d) => ({ ...d, meal_date: e.target.value }))}
              />
            </Field>
            <Field label="Title">
              <Input
                placeholder="e.g. April 24 Lunch"
                value={draft.title}
                onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
              />
            </Field>
            <Field label="Cutoff time">
              <TimePicker
                value={draft.cutoff_time}
                onChange={(t) => setDraft((d) => ({ ...d, cutoff_time: t }))}
                ariaLabel="Cutoff time"
              />
            </Field>
            <Field label="Pickup ready at">
              <TimePicker
                value={draft.pickup_ready_at}
                onChange={(t) => setDraft((d) => ({ ...d, pickup_ready_at: t }))}
                ariaLabel="Pickup ready at"
              />
            </Field>
            <Field label="Pickup window closes">
              <TimePicker
                value={draft.pickup_until}
                onChange={(t) => setDraft((d) => ({ ...d, pickup_until: t }))}
                ariaLabel="Pickup window closes"
              />
            </Field>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-white p-5">
          <div className="mb-3">
            <h3 className="text-sm font-semibold">Items ({draft.items.length})</h3>
          </div>
          <p className="mb-2 text-xs text-muted-foreground">
            The number is the <span className="font-medium text-foreground">stock quantity</span>{" "}
            available this campaign — leave blank for unlimited. Price comes from the dish master.
          </p>
          {draft.items.length === 0 && (
            <p className="text-sm text-muted-foreground">No items yet. Add from the library below.</p>
          )}
          {draft.items.length > 0 && (
            <ul className="divide-y divide-border">
              {draft.items.map((it, i) => {
                const dish = dishById[it.dish_id];
                if (!dish) return null;
                return (
                  <li key={it.dish_id} className="flex items-center gap-3 py-2">
                    <span className="text-base">{dish.icon ?? "\u{1F37D}"}</span>
                    <div className="flex-1">
                      <div className="text-sm font-medium">{dish.name}</div>
                      <div className="text-xs text-muted-foreground capitalize">
                        {dish.category} · default {rupee(Number(dish.default_price))}
                      </div>
                    </div>
                    <div className="flex flex-col items-end">
                      <Input
                        className="w-24"
                        placeholder="∞"
                        inputMode="numeric"
                        value={it.stock_quantity}
                        onChange={(e) =>
                          setDraft((d) => ({
                            ...d,
                            items: d.items.map((x, j) =>
                              j === i
                                ? { ...x, stock_quantity: e.target.value.replace(/[^\d]/g, "") }
                                : x,
                            ),
                          }))
                        }
                        aria-label={`Stock quantity for ${dish.name}`}
                      />
                      <span className="mt-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
                        {it.stock_quantity.trim() === "" ? "unlimited" : "qty in stock"}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeItem(i)}
                      className="text-muted-foreground hover:text-danger"
                      aria-label="Remove"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-border bg-white p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold">Combos ({draft.combos.length})</h3>
            <Button variant="outline" size="sm" onClick={addCombo}>
              + Add combo
            </Button>
          </div>
          {draft.combos.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Optional. e.g. "With rice, papad, curd, pickle — ₹160".
            </p>
          )}
          {draft.combos.map((c, i) => (
            <div
              key={i}
              className="mt-3 grid gap-2 rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-[1fr_120px_auto]"
            >
              <Input
                value={c.label}
                onChange={(e) => updateCombo(i, { label: e.target.value })}
                placeholder="Combo label"
              />
              <Input
                inputMode="decimal"
                value={c.price}
                onChange={(e) => updateCombo(i, { price: e.target.value.replace(/[^\d.]/g, "") })}
                placeholder="₹"
              />
              <button
                type="button"
                onClick={() => removeCombo(i)}
                className="justify-self-end text-muted-foreground hover:text-danger"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>

        {/* Add-from-library picker — height-capped so the full dish master never
            inflates the page and pushes the actions off-screen. */}
        <div className="rounded-xl border border-border bg-white p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Add from library</h3>
            <Input
              placeholder="Search library..."
              value={dishQuery}
              onChange={(e) => setDishQuery(e.target.value)}
              className="max-w-xs"
            />
          </div>
          <div className="max-h-72 overflow-y-auto rounded-md border border-border p-2">
            {(() => {
              const available = filteredDishes.filter(
                (d) => !draft.items.some((i) => i.dish_id === d.id),
              );
              if (available.length === 0) {
                return (
                  <p className="px-1 py-6 text-center text-sm text-muted-foreground">
                    {dishQuery.trim() ? "No dishes match." : "All dishes added."}
                  </p>
                );
              }
              return (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {available.map((d) => (
                    <li key={d.id}>
                      <button
                        type="button"
                        onClick={() => addDish(d.id)}
                        className="flex w-full items-center justify-between gap-2 rounded-md border border-border bg-white px-3 py-2 text-left text-sm hover:border-brand-green"
                      >
                        <span className="flex items-center gap-2">
                          <span>{d.icon ?? "\u{1F37D}"}</span>
                          <span className="truncate">{d.name}</span>
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {rupee(Number(d.default_price))}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              );
            })()}
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-danger/30 bg-danger/5 p-3 text-sm text-danger">
            {error}
          </div>
        )}

        {published && (
          <div
            ref={publishedRef}
            className="rounded-md border border-success/30 bg-success/5 p-4"
          >
            <div className="text-sm font-semibold text-success">Published! Share this link:</div>
            <div className="mt-2 break-all rounded-md bg-white px-3 py-2 font-mono text-xs">
              {published.url}
            </div>
            <div className="mt-2 flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigator.clipboard.writeText(published.url)}
              >
                Copy link
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const msg = encodeURIComponent(
                    `${draft.title}\nOrder before ${formatTime12(draft.cutoff_time)}\n${published.url}`,
                  );
                  window.open(`https://wa.me/?text=${msg}`, "_blank");
                }}
              >
                Share on WhatsApp
              </Button>
            </div>
          </div>
        )}

        {/* Sticky so Save/Publish is always reachable without scrolling past
            the whole form + library. */}
        <div className="sticky bottom-0 z-20 -mx-5 border-t border-border bg-white/90 px-5 py-3 backdrop-blur pb-[max(env(safe-area-inset-bottom),0.75rem)]">
          <div className="flex items-center gap-3">
            <Button onClick={() => saveDraft({ publish: false })} disabled={saving} variant="outline">
              {saving ? "Saving..." : "Save draft"}
            </Button>
            <Button onClick={() => saveDraft({ publish: true })} disabled={saving}>
              {saving ? "Publishing..." : "Publish"}
            </Button>
          </div>
        </div>
      </div>

      {/* ── Campaigns panel (full width, tab-gated) ── */}
      <aside className={activeTab === "recent" ? "space-y-3" : "hidden"}>
        <div className="rounded-xl border border-border bg-white p-4">
          <h3 className="text-sm font-semibold">Recent campaigns</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            &ldquo;Edit&rdquo; loads the campaign back into the form to update it
            in place. &ldquo;Clone&rdquo; starts today&apos;s campaign from a past
            one. Copy the share link any time.
          </p>
          <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {initialMenus.map((m) => (
              <li key={m.id} className="space-y-2 rounded-lg border border-border p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{m.title}</div>
                    <div className="text-xs text-muted-foreground">
                      {formatMealLabel(m.meal_type)} · {m.meal_date} ·{" "}
                      <span className={m.status === "published" ? "text-success" : ""}>
                        {m.status}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-3 text-xs font-medium">
                    <button
                      onClick={() => editExisting(m.id)}
                      className="text-foreground hover:underline"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => cloneExisting(m.id)}
                      className="text-brand-green hover:underline"
                    >
                      Clone
                    </button>
                    <button
                      onClick={() => deleteExisting(m)}
                      className="text-muted-foreground hover:text-danger"
                    >
                      Delete
                    </button>
                  </div>
                </div>
                {m.status === "published" && <ShareRow menu={m} />}
              </li>
            ))}
            {initialMenus.length === 0 && (
              <li className="py-4 text-center text-xs text-muted-foreground sm:col-span-2 lg:col-span-3">
                No past campaigns yet.
              </li>
            )}
          </ul>
        </div>
      </aside>
    </div>
  );
}

function TabButton({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "flex-1 rounded-lg px-3 py-2 text-sm font-semibold transition",
        active
          ? "bg-foreground text-white shadow-sm"
          : "text-foreground/65 hover:bg-white/60 hover:text-foreground",
      ].join(" ")}
    >
      {label}
    </button>
  );
}

/**
 * Copy / WhatsApp share row for a published menu. Surfaces the link
 * persistently so the admin can grab it any time, not just right after
 * the publish step.
 */
function ShareRow({ menu }: { menu: Menu }) {
  const [copied, setCopied] = useState(false);

  function url() {
    if (typeof window === "undefined") return `/l/${menu.slug}`;
    return `${window.location.origin}/l/${menu.slug}`;
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable — fallback: open link.
      window.open(url(), "_blank");
    }
  }

  function shareWhatsapp() {
    const msg = encodeURIComponent(
      `${menu.title}\nOrder before ${formatTime12(menu.cutoff_time)}\n${url()}`,
    );
    window.open(`https://wa.me/?text=${msg}`, "_blank");
  }

  return (
    <div className="flex items-center gap-2 rounded-md border border-border bg-muted/30 px-2 py-1.5 text-[11px]">
      <Link2 className="h-3 w-3 shrink-0 text-muted-foreground" />
      <span className="truncate font-mono">/l/{menu.slug}</span>
      <button
        type="button"
        onClick={copy}
        className="ml-auto inline-flex items-center gap-1 rounded border border-border bg-white px-1.5 py-0.5 hover:bg-muted"
        title="Copy link"
      >
        {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
        {copied ? "Copied" : "Copy"}
      </button>
      <button
        type="button"
        onClick={shareWhatsapp}
        className="inline-flex items-center gap-1 rounded border border-border bg-white px-1.5 py-0.5 hover:bg-muted"
        title="Share on WhatsApp"
      >
        <MessageCircle className="h-3 w-3" />
      </button>
    </div>
  );
}


function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-sm font-medium">{label}</span>
      {children}
    </label>
  );
}
