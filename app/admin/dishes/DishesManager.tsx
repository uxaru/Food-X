"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { rupee } from "@/lib/format";
import type { Dish, DishCategory } from "@/lib/db/types";

const CATEGORIES: DishCategory[] = [
  "dinner",
  "lunch",
  "pickle_podi",
  "sweet_savory",
  "other",
];

const CATEGORY_LABEL: Record<DishCategory, string> = {
  dinner: "Dinner",
  lunch: "Lunch",
  pickle_podi: "Pickle & podi",
  sweet_savory: "Sweets & savories",
  other: "Other",
};

export function DishesManager({ initial }: { initial: Dish[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<DishCategory | "all">("all");
  const [editing, setEditing] = useState<Dish | null>(null);
  const [creating, setCreating] = useState(false);

  // Per-category counts power the chip badges so the admin sees how many
  // dishes live in each bucket before clicking through.
  const countsByCategory: Record<DishCategory | "all", number> = {
    all: initial.length,
    dinner: 0,
    lunch: 0,
    pickle_podi: 0,
    sweet_savory: 0,
    other: 0,
  };
  for (const d of initial) countsByCategory[d.category] += 1;

  const filtered = initial.filter((d) => {
    if (categoryFilter !== "all" && d.category !== categoryFilter) return false;
    if (
      query &&
      !(d.name + " " + (d.description ?? "") + " " + d.category)
        .toLowerCase()
        .includes(query.toLowerCase())
    )
      return false;
    return true;
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Input
          placeholder="Search dishes…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="max-w-xs"
        />
        <Button onClick={() => setCreating(true)}>+ New dish</Button>
      </div>

      {/* Category filter chips — quick lateral switch between buckets. */}
      <div className="flex flex-wrap items-center gap-2">
        <CategoryChip
          label="All"
          count={countsByCategory.all}
          active={categoryFilter === "all"}
          onClick={() => setCategoryFilter("all")}
        />
        {CATEGORIES.map((c) => (
          <CategoryChip
            key={c}
            label={CATEGORY_LABEL[c]}
            count={countsByCategory[c]}
            active={categoryFilter === c}
            onClick={() => setCategoryFilter(c)}
          />
        ))}
      </div>

      {/* Desktop table */}
      <div className="hidden overflow-x-auto rounded-xl border border-border bg-white md:block">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-3">Dish</th>
              <th className="px-4 py-3">Category</th>
              <th className="px-4 py-3">Price</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filtered.map((d) => (
              <tr key={d.id} className={d.archived ? "bg-muted/30 text-muted-foreground" : ""}>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="text-base leading-none">{d.icon ?? "🍽️"}</span>
                    <div>
                      <div className="font-medium">{d.name}</div>
                      {d.description && (
                        <div className="text-xs text-muted-foreground">{d.description}</div>
                      )}
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3">{CATEGORY_LABEL[d.category] ?? d.category}</td>
                <td className="px-4 py-3">{rupee(Number(d.default_price))}</td>
                <td className="px-4 py-3">
                  {d.archived ? (
                    <span className="text-xs text-muted-foreground">Archived</span>
                  ) : (
                    <span className="text-xs text-success">Active</span>
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  <button
                    className="text-brand-green hover:underline"
                    onClick={() => setEditing(d)}
                  >
                    Edit
                  </button>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-sm text-muted-foreground">
                  No dishes match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile card list */}
      <ul className="space-y-2 md:hidden">
        {filtered.map((d) => (
          <li
            key={d.id}
            className={[
              "rounded-xl border border-border bg-white p-3",
              d.archived ? "opacity-60" : "",
            ].join(" ")}
          >
            <div className="flex items-start gap-3">
              <span className="mt-0.5 text-2xl leading-none">{d.icon ?? "🍽️"}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold">{d.name}</div>
                    {d.description && (
                      <div className="line-clamp-2 text-xs text-muted-foreground">
                        {d.description}
                      </div>
                    )}
                  </div>
                  <button
                    onClick={() => setEditing(d)}
                    className="shrink-0 rounded-md border border-border bg-white px-2 py-1 text-xs font-semibold text-brand-green hover:bg-brand-green/5"
                  >
                    Edit
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-foreground">
                    {CATEGORY_LABEL[d.category] ?? d.category}
                  </span>
                  <span className="font-semibold tabular-nums text-foreground">
                    {rupee(Number(d.default_price))}
                  </span>
                  <span
                    className={
                      d.archived
                        ? "text-muted-foreground"
                        : "font-medium text-success"
                    }
                  >
                    {d.archived ? "Archived" : "Active"}
                  </span>
                </div>
              </div>
            </div>
          </li>
        ))}
        {filtered.length === 0 && (
          <li className="rounded-xl border border-dashed border-border bg-muted/30 px-4 py-8 text-center text-sm text-muted-foreground">
            No dishes match.
          </li>
        )}
      </ul>

      {(creating || editing) && (
        <DishForm
          initial={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={() => {
            setCreating(false);
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function DishForm({
  initial,
  onClose,
  onSaved,
}: {
  initial: Dish | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [icon, setIcon] = useState(initial?.icon ?? "");
  const [price, setPrice] = useState(initial ? String(initial.default_price) : "35");
  const [category, setCategory] = useState<DishCategory>(initial?.category ?? "other");
  const [archived, setArchived] = useState(initial?.archived ?? false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const n = name.trim();
    const p = Number(price);
    if (!n) return setError("Name is required.");
    if (!Number.isFinite(p) || p < 0) return setError("Price must be a non-negative number.");

    setPending(true);
    const body = {
      name: n,
      description: description.trim() || null,
      icon: icon.trim() || null,
      default_price: p,
      category,
      archived,
    };
    const url = initial ? `/api/dishes/${initial.id}` : "/api/dishes";
    const method = initial ? "PATCH" : "POST";
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setPending(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Could not save dish.");
      return;
    }
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4">
      <form
        onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-xl border border-border bg-white p-6 shadow-xl"
      >
        <h2 className="text-lg font-semibold">{initial ? "Edit dish" : "New dish"}</h2>

        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Field label="Description (optional)">
          <Input value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Icon (emoji)">
            <Input value={icon} onChange={(e) => setIcon(e.target.value)} placeholder="🍛" />
          </Field>
          <Field label="Default price (₹)">
            <Input
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ""))}
            />
          </Field>
        </div>
        <Field label="Category">
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as DishCategory)}
            className="h-11 w-full rounded-md border border-input bg-white px-3"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </Field>
        {initial && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={archived}
              onChange={(e) => setArchived(e.target.checked)}
              className="h-4 w-4 accent-brand-green"
            />
            Archive this dish
          </label>
        )}

        {error && (
          <div className="rounded-md border border-danger/30 bg-danger/5 p-3 text-sm text-danger">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </div>
  );
}

function CategoryChip({
  label,
  count,
  active,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition",
        active
          ? "border-foreground bg-foreground text-white"
          : "border-border bg-white text-muted-foreground hover:border-foreground/40 hover:text-foreground",
      ].join(" ")}
    >
      <span>{label}</span>
      <span
        className={[
          "rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums",
          active ? "bg-white/20 text-white" : "bg-muted text-foreground",
        ].join(" ")}
      >
        {count}
      </span>
    </button>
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
