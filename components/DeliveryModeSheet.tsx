"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bike,
  Briefcase,
  Home,
  MapPin,
  Plus as PlusIcon,
  ShoppingBag,
  Star,
  Truck,
  X,
} from "lucide-react";
import { AddressForm } from "@/components/AddressForm";
import { Button } from "@/components/ui/button";
import type { CustomerAddress } from "@/lib/db/addresses";
import { useFulfillment, type FulfillmentChoice } from "@/components/cart/useFulfillment";

type Props = {
  open: boolean;
  onClose: () => void;
  addresses: CustomerAddress[];
  signedIn: boolean;
};

export function DeliveryModeSheet({ open, onClose, addresses, signedIn }: Props) {
  const router = useRouter();
  const { choice, addressId, setPickup, setHome, setPartner } = useFulfillment();

  const initialChoice: FulfillmentChoice = choice ?? "home";
  const initialAddrId =
    addressId ??
    addresses.find((a) => a.is_default)?.id ??
    addresses[0]?.id ??
    null;

  const [draftChoice, setDraftChoice] = useState<FulfillmentChoice>(initialChoice);
  const [draftAddrId, setDraftAddrId] = useState<string | null>(initialAddrId);
  const [localAddresses, setLocalAddresses] = useState<CustomerAddress[]>(addresses);
  const [adding, setAdding] = useState(false);

  // Resync when the sheet opens fresh (avoids stale draft after closing/reopening).
  useEffect(() => {
    if (!open) return;
    setDraftChoice(choice ?? "home");
    setDraftAddrId(
      addressId ??
        localAddresses.find((a) => a.is_default)?.id ??
        localAddresses[0]?.id ??
        null,
    );
    setAdding(false);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lock body scroll while open + close on ESC.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const canConfirm = draftChoice === "pickup" || !!draftAddrId;

  function confirm() {
    if (draftChoice === "pickup") {
      setPickup();
    } else if (draftAddrId) {
      if (draftChoice === "partner") setPartner(draftAddrId);
      else setHome(draftAddrId);
    } else {
      return;
    }
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 bg-black/40 backdrop-blur-sm transition-opacity animate-[fadeIn_0.18s_ease-out]"
      />
      <div
        role="dialog"
        aria-modal="true"
        className="relative mx-auto w-full max-w-md rounded-t-3xl bg-white shadow-2xl shadow-black/30 ring-1 ring-black/5 sm:max-w-lg animate-[sheetUp_0.24s_ease-out]"
      >
        <style jsx global>{`
          @keyframes fadeIn {
            from { opacity: 0; }
            to { opacity: 1; }
          }
          @keyframes sheetUp {
            from { transform: translateY(100%); }
            to { transform: translateY(0); }
          }
        `}</style>

        <div className="flex items-center justify-between px-5 pt-4">
          <h2 className="text-lg font-bold">How do you want it?</h2>
          <button
            type="button"
            onClick={onClose}
            className="grid h-9 w-9 place-items-center rounded-full text-muted-foreground hover:bg-muted"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="max-h-[70vh] overflow-y-auto px-5 pb-5">
          {/* Mode toggle */}
          <div className="mt-3 grid grid-cols-3 gap-2 rounded-2xl bg-muted/60 p-1.5">
            <ModePill
              icon={<Bike className="h-4 w-4" />}
              label="Home"
              active={draftChoice === "home"}
              onClick={() => setDraftChoice("home")}
            />
            <ModePill
              icon={<Truck className="h-4 w-4" />}
              label="Partner"
              active={draftChoice === "partner"}
              onClick={() => setDraftChoice("partner")}
            />
            <ModePill
              icon={<ShoppingBag className="h-4 w-4" />}
              label="Pickup"
              active={draftChoice === "pickup"}
              onClick={() => setDraftChoice("pickup")}
            />
          </div>

          {draftChoice === "partner" && (
            <p className="mt-3 rounded-xl border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              Delivered via a partner service (Porter / Uber / Dunzo) to your address.
            </p>
          )}

          {/* Pickup body */}
          {draftChoice === "pickup" && (
            <div className="mt-5 rounded-2xl border border-border bg-emerald-50/40 p-4">
              <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-brand-gold">
                Pickup
              </div>
              <p className="mt-1 text-sm text-foreground">
                Pick up directly from the store — free, ready by the time shown on the
                menu.
              </p>
            </div>
          )}

          {/* Home / partner delivery body — both deliver to a saved address */}
          {draftChoice !== "pickup" && (
            <div className="mt-4">
              {!signedIn ? (
                <p className="rounded-xl border border-dashed border-border bg-muted/40 p-4 text-sm text-muted-foreground">
                  Sign in to add a delivery address.
                </p>
              ) : (
                <>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">
                      Deliver to
                    </span>
                    {localAddresses.length > 0 && !adding && (
                      <button
                        type="button"
                        onClick={() => setAdding(true)}
                        className="text-xs font-semibold text-brand-green hover:underline"
                      >
                        + Add new
                      </button>
                    )}
                  </div>

                  {localAddresses.length === 0 && !adding && (
                    <div className="rounded-xl border border-dashed border-border bg-muted/30 p-4 text-center">
                      <p className="text-sm text-muted-foreground">
                        No saved addresses yet.
                      </p>
                      <Button
                        type="button"
                        onClick={() => setAdding(true)}
                        className="mt-3"
                      >
                        <PlusIcon className="h-4 w-4" /> Add an address
                      </Button>
                    </div>
                  )}

                  {localAddresses.length > 0 && !adding && (
                    <ul className="space-y-2">
                      {localAddresses.map((a) => (
                        <li key={a.id}>
                          <label
                            className={
                              draftAddrId === a.id
                                ? "flex cursor-pointer items-start gap-3 rounded-xl border-2 border-emerald-600 bg-emerald-50/60 p-3"
                                : "flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-white p-3 hover:border-emerald-500/40"
                            }
                          >
                            <input
                              type="radio"
                              checked={draftAddrId === a.id}
                              onChange={() => setDraftAddrId(a.id)}
                              className="mt-1 h-4 w-4 accent-emerald-600"
                            />
                            <LabelIcon label={a.label} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-semibold">{a.label}</span>
                                {a.is_default && (
                                  <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-emerald-700">
                                    <Star className="h-2.5 w-2.5" fill="currentColor" /> Default
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                                {a.address}
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                PIN {a.pincode}
                              </div>
                            </div>
                          </label>
                        </li>
                      ))}
                    </ul>
                  )}

                  {adding && (
                    <div className="mt-3">
                      <AddressForm
                        initial={null}
                        onCancel={() => setAdding(false)}
                        onSaved={(saved) => {
                          setLocalAddresses((prev) => {
                            const updated = saved.is_default
                              ? prev.map((p) => ({ ...p, is_default: false }))
                              : prev;
                            const idx = updated.findIndex((p) => p.id === saved.id);
                            if (idx >= 0) {
                              const copy = [...updated];
                              copy[idx] = saved;
                              return copy;
                            }
                            return [saved, ...updated];
                          });
                          setDraftAddrId(saved.id);
                          setAdding(false);
                          router.refresh();
                        }}
                      />
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <div className="border-t border-border bg-white px-5 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-3">
          <button
            type="button"
            onClick={confirm}
            disabled={!canConfirm}
            className="flex w-full items-center justify-center rounded-2xl bg-emerald-600 px-5 py-3.5 text-sm font-bold uppercase tracking-wide text-white shadow-lg shadow-emerald-900/20 ring-1 ring-white/10 transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 sm:text-base"
          >
            {draftChoice === "pickup" ? "Confirm pickup" : "Confirm delivery"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ModePill({
  icon,
  label,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        active
          ? "flex items-center justify-center gap-2 rounded-xl bg-white px-3 py-2.5 text-sm font-bold text-emerald-700 shadow-sm ring-1 ring-emerald-200"
          : "flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-muted-foreground transition hover:text-foreground"
      }
    >
      <span>{icon}</span>
      <span>{label}</span>
    </button>
  );
}

function LabelIcon({ label }: { label: string }) {
  const lower = label.toLowerCase();
  const Icon = lower.includes("home")
    ? Home
    : lower.includes("work") || lower.includes("office")
      ? Briefcase
      : MapPin;
  return (
    <div className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-brand-cream/60 text-brand-green">
      <Icon className="h-4 w-4" />
    </div>
  );
}
