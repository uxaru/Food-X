"use client";

import { useState } from "react";
import { Loader2, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CustomerAddress } from "@/lib/db/addresses";

const PRESETS = ["Home", "Work", "Other"] as const;

export function AddressForm({
  initial,
  onCancel,
  onSaved,
}: {
  initial: CustomerAddress | null;
  onCancel: () => void;
  onSaved: (saved: CustomerAddress) => void;
}) {
  const [label, setLabel] = useState(initial?.label ?? "Home");
  const [customLabel, setCustomLabel] = useState(
    initial && !PRESETS.includes(initial.label as (typeof PRESETS)[number])
      ? initial.label
      : "",
  );
  const [address, setAddress] = useState(initial?.address ?? "");
  const [pincode, setPincode] = useState(initial?.pincode ?? "");
  const [landmark, setLandmark] = useState(initial?.landmark ?? "");
  const [lat, setLat] = useState<number | null>(initial?.lat ?? null);
  const [lng, setLng] = useState<number | null>(initial?.lng ?? null);
  const [isDefault, setIsDefault] = useState(initial?.is_default ?? false);
  const [pending, setPending] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function locateMe() {
    setError(null);
    if (!navigator.geolocation) {
      setError("Geolocation isn't available on this device.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        setLat(latitude);
        setLng(longitude);
        const res = await fetch("/api/me/geocode", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lat: latitude, lng: longitude }),
        });
        setLocating(false);
        if (!res.ok) {
          setError("Couldn't look up the address — please type it manually.");
          return;
        }
        const body = await res.json();
        if (body.address) setAddress(body.address);
        if (body.pincode) setPincode(body.pincode);
      },
      (err) => {
        setLocating(false);
        setError(
          err.code === err.PERMISSION_DENIED
            ? "Location permission denied. You can still type the address manually."
            : `Couldn't get your location (${err.message}).`,
        );
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const finalLabel = label === "Other" && customLabel.trim() ? customLabel.trim() : label;
    if (!address.trim()) return setError("Address is required.");
    if (!/^\d{6}$/.test(pincode)) return setError("Pincode must be 6 digits.");

    setPending(true);
    const payload = {
      label: finalLabel,
      address: address.trim(),
      pincode,
      landmark: landmark.trim() || null,
      lat,
      lng,
      is_default: isDefault,
    };
    const res = await fetch(initial ? `/api/me/addresses/${initial.id}` : "/api/me/addresses", {
      method: initial ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    setPending(false);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error ?? "Could not save address.");
      return;
    }
    onSaved(body.address as CustomerAddress);
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border border-border bg-white p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">
          {initial ? "Edit address" : "New address"}
        </h2>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={locateMe}
          disabled={locating}
        >
          {locating ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" /> Locating…
            </>
          ) : (
            <>
              <MapPin className="h-4 w-4" /> Use current location
            </>
          )}
        </Button>
      </div>

      <div className="space-y-1.5">
        <span className="block text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Save as
        </span>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setLabel(p)}
              className={
                label === p
                  ? "rounded-full bg-brand-green px-3 py-1.5 text-xs font-medium text-white"
                  : "rounded-full border border-border bg-white px-3 py-1.5 text-xs font-medium text-muted-foreground hover:border-brand-green/60 hover:text-brand-green"
              }
            >
              {p}
            </button>
          ))}
        </div>
        {label === "Other" && (
          <Input
            placeholder="e.g. Mom's place"
            value={customLabel}
            onChange={(e) => setCustomLabel(e.target.value)}
            className="mt-2"
          />
        )}
      </div>

      <div className="space-y-1.5">
        <span className="block text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Address (with landmark)
        </span>
        <textarea
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          rows={3}
          className="w-full resize-none rounded-md border border-input bg-white px-3 py-2 text-base shadow-sm focus-visible:border-brand-green focus-visible:outline-none"
          required
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <span className="block text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Pincode
          </span>
          <Input
            inputMode="numeric"
            maxLength={6}
            value={pincode}
            onChange={(e) => setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            required
          />
        </div>
        <div className="space-y-1.5">
          <span className="block text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Landmark (optional)
          </span>
          <Input value={landmark} onChange={(e) => setLandmark(e.target.value)} />
        </div>
      </div>

      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        <input
          type="checkbox"
          checked={isDefault}
          onChange={(e) => setIsDefault(e.target.checked)}
          className="h-4 w-4 accent-brand-green"
        />
        Make this my default delivery address
      </label>

      {error && (
        <div className="rounded-md border border-danger/30 bg-danger/5 p-3 text-sm text-danger">
          {error}
        </div>
      )}

      <div className="flex gap-2 pt-1">
        <Button type="button" variant="outline" onClick={onCancel} className="flex-1">
          Cancel
        </Button>
        <Button type="submit" disabled={pending} className="flex-1">
          {pending ? "Saving…" : initial ? "Save changes" : "Save address"}
        </Button>
      </div>
    </form>
  );
}
