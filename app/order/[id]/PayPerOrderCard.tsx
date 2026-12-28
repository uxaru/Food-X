"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Banknote, Camera, Check, Clock } from "lucide-react";
import { rupee } from "@/lib/format";
import { buildAppUpiUri, type BuildUpiOpts, type UpiApp } from "@/lib/upi";

export type PayStatus = "unpaid" | "verifying" | "paid" | "cod";
type Choice = UpiApp | "cod" | null;

type AppTile = { id: UpiApp; name: string; logo: string };
const APPS: AppTile[] = [
  { id: "gpay", name: "GPay", logo: "/UPI_logo/googlepay-square.svg" },
  { id: "phonepe", name: "PhonePe", logo: "/UPI_logo/phonepe-square.svg" },
  { id: "paytm", name: "Paytm", logo: "/UPI_logo/paytm-square.svg" },
  { id: "amazonpay", name: "Amazon", logo: "/UPI_logo/amazonpay-square.svg" },
];

export function PayPerOrderCard({
  orderId,
  amount,
  status,
  riderName,
  upiOpts,
  initialUtr,
  screenshotUrl,
}: {
  orderId: string;
  amount: number;
  status: PayStatus;
  riderName: string | null;
  upiOpts: BuildUpiOpts;
  initialUtr: string;
  screenshotUrl: string | null;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [choice, setChoice] = useState<Choice>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [utr, setUtr] = useState(initialUtr.replace(/\D/g, "").slice(0, 12));
  const [busy, setBusy] = useState<null | "cod" | "online" | "proof">(null);
  const [error, setError] = useState<string | null>(null);

  const showChoose = status === "unpaid";
  const showAlreadyPaid = status === "unpaid" || status === "verifying";
  const proofReady = !!file || utr.length === 12;

  function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size === 0) {
      setError("That photo came through empty. Open it in Photos first, then try again.");
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    setError(null);
    setFile(f);
    setPreview(URL.createObjectURL(f));
  }

  async function post(url: string, body?: BodyInit, json?: boolean) {
    const res = await fetch(url, {
      method: "POST",
      ...(json ? { headers: { "Content-Type": "application/json" } } : {}),
      body,
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Something went wrong.");
  }

  async function confirmCod() {
    if (busy) return;
    setBusy("cod");
    setError(null);
    try {
      await post(`/api/orders/${orderId}/payment-method`, JSON.stringify({ method: "cod" }), true);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  async function changeToOnline() {
    if (busy) return;
    setBusy("online");
    setError(null);
    try {
      await post(`/api/orders/${orderId}/payment-method`, JSON.stringify({ method: "online" }), true);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  async function sendProof() {
    if (busy || !proofReady) return;
    setBusy("proof");
    setError(null);
    try {
      if (file) {
        const fd = new FormData();
        fd.append("file", file);
        await post(`/api/orders/${orderId}/payment-screenshot`, fd);
      }
      if (utr.length === 12) {
        await post(`/api/orders/${orderId}/utr`, JSON.stringify({ utr }), true);
      }
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  return (
    <div className="rounded-[20px] bg-white p-5 shadow-[0_1px_3px_rgba(16,32,24,0.07)]">
      <div className="text-[12px] font-bold uppercase tracking-[0.16em] text-[#7A8A82]">
        Payment
      </div>

      {/* B1 — status block */}
      <StatusBlock status={status} amount={amount} riderName={riderName} hasScreenshot={!!screenshotUrl} utr={initialUtr} />

      {/* B2 — choose how to pay (unpaid only) */}
      {showChoose && (
        <>
          <div className="mt-3.5 text-[13px] text-[#7A8A82]">Pay now by UPI</div>
          <div className="mt-2.5 grid grid-cols-4 gap-2">
            {APPS.map((app) => {
              const on = choice === app.id;
              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => setChoice(app.id)}
                  className={`flex flex-col items-center rounded-[14px] border px-1 pb-2.5 pt-3 ${
                    on ? "border-[#DC2626] bg-[#FEF2F2]" : "border-[#E3E8E5] bg-white"
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={app.logo} alt="" className="h-[34px] w-[34px] rounded-[10px] object-contain" />
                  <span
                    className={`mt-[7px] text-[12px] font-semibold ${on ? "text-[#DC2626]" : "text-[#54655C]"}`}
                  >
                    {app.name}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setChoice("any")}
            className={`mt-2.5 flex h-12 w-full items-center justify-center rounded-[14px] border text-[15px] font-semibold ${
              choice === "any"
                ? "border-[#DC2626] bg-[#FEF2F2] text-[#DC2626]"
                : "border-[#E3E8E5] bg-white text-[#54655C]"
            }`}
          >
            Any other UPI app
          </button>

          <div className="my-[18px] flex items-center gap-3">
            <div className="h-px flex-1 bg-[#EEF1EF]" />
            <span className="text-[12px] font-bold tracking-[0.1em] text-[#9AA8A1]">OR</span>
            <div className="h-px flex-1 bg-[#EEF1EF]" />
          </div>

          <button
            type="button"
            onClick={() => setChoice("cod")}
            className={`flex w-full items-center gap-3 rounded-[14px] border px-4 py-3.5 text-left ${
              choice === "cod" ? "border-[#DC2626] bg-[#FEF2F2]" : "border-[#E3E8E5] bg-white"
            }`}
          >
            <span
              className={`grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[10px] ${
                choice === "cod" ? "bg-[#DC2626] text-white" : "bg-[#F4F6F4] text-[#54655C]"
              }`}
            >
              <Banknote className="h-[18px] w-[18px]" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-bold text-[#141A17]">Cash on delivery</span>
              <span className="mt-0.5 block text-[13px] text-[#7A8A82]">
                Hand {rupee(amount)} to {riderName ?? "the delivery partner"} at your door
              </span>
            </span>
            <span
              className={`grid h-5 w-5 shrink-0 place-items-center rounded-full ${
                choice === "cod" ? "border-[6px] border-[#DC2626]" : "border-2 border-[#D5DEDA]"
              }`}
            />
          </button>

          <PrimaryCta
            choice={choice}
            amount={amount}
            upiOpts={upiOpts}
            busyCod={busy === "cod"}
            onCod={confirmCod}
          />
        </>
      )}

      {/* B3 — already paid? (unpaid + verifying) */}
      {showAlreadyPaid && (
        <div className="mt-5 border-t border-[#EEF1EF] pt-4">
          <div className="text-[15px] font-bold leading-[1.3] text-[#141A17]">Already paid?</div>
          <div className="mt-0.5 text-[13px] text-[#7A8A82]">
            Send the screenshot or UPI reference
          </div>

          {status === "verifying" ? (
            <div className="mt-3.5 flex h-[50px] items-center justify-center gap-2 rounded-[14px] bg-[#FEF2F2] text-[15px] font-bold text-[#DC2626]">
              <Check className="h-4 w-4" strokeWidth={3} /> Sent — we&rsquo;ll confirm shortly
            </div>
          ) : (
            <>
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onPickFile} />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className={`mt-3.5 flex h-[50px] w-full items-center justify-center gap-2.5 rounded-[14px] text-[15px] font-bold ${
                  file
                    ? "border border-[#DC2626] bg-[#FEF2F2] text-[#DC2626]"
                    : "border border-dashed border-[#D5DEDA] bg-white text-[#141A17]"
                }`}
              >
                <Camera className={`h-[18px] w-[18px] ${file ? "text-[#DC2626]" : "text-[#54655C]"}`} />
                {file ? "Screenshot attached" : "Upload payment screenshot"}
              </button>
              {preview && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview} alt="" className="mt-2 max-h-40 w-auto rounded-[12px] border border-[#E3E8E5] object-contain" />
              )}

              <input
                value={utr}
                onChange={(e) => setUtr(e.target.value.replace(/\D/g, "").slice(0, 12))}
                inputMode="numeric"
                maxLength={12}
                placeholder="Or type the 12-digit UPI reference"
                aria-label="UPI reference number"
                className="mt-2.5 h-[50px] w-full rounded-[14px] border border-[#E3E8E5] px-4 text-[15px] text-[#141A17] outline-none focus:border-[#DC2626]"
              />

              <button
                type="button"
                onClick={sendProof}
                disabled={!proofReady || busy === "proof"}
                className={`mt-3 h-[50px] w-full rounded-[14px] text-[15px] font-bold ${
                  proofReady ? "bg-[#141A17] text-white" : "bg-[#F4F6F4] text-[#A3AFA9]"
                }`}
              >
                {busy === "proof" ? "Sending…" : "Send for verification"}
              </button>
            </>
          )}
        </div>
      )}

      {/* B4 — settled link */}
      {status === "cod" && (
        <button
          type="button"
          onClick={changeToOnline}
          disabled={busy === "online"}
          className="mt-3.5 w-full text-center text-[14px] font-bold text-[#DC2626] disabled:opacity-60"
        >
          {busy === "online" ? "Switching…" : "Change to online payment"}
        </button>
      )}
      {status === "paid" && (
        <a
          href={`/order/${orderId}/invoice`}
          className="mt-3.5 block text-center text-[14px] font-bold text-[#DC2626]"
        >
          View receipt
        </a>
      )}

      {error && <p className="mt-2.5 text-[13px] text-[#B4601C]">{error}</p>}
    </div>
  );
}

function StatusBlock({
  status,
  amount,
  riderName,
  hasScreenshot,
  utr,
}: {
  status: PayStatus;
  amount: number;
  riderName: string | null;
  hasScreenshot: boolean;
  utr: string;
}) {
  const map = {
    unpaid: {
      bg: "bg-[#FBEEE4]",
      tone: "text-[#8F4A12]",
      iconWrap: "bg-[#B4601C]",
      icon: <AlertTriangle className="h-[17px] w-[17px] text-white" strokeWidth={2.5} />,
      title: "NOT PAID YET",
      note: "due for this order",
    },
    verifying: {
      bg: "bg-[#FEF2F2]",
      tone: "text-[#DC2626]",
      iconWrap: "bg-[#DC2626]",
      icon: <Clock className="h-[17px] w-[17px] text-white" strokeWidth={2.5} />,
      title: "CHECKING YOUR PAYMENT",
      note: hasScreenshot ? "· screenshot received" : utr ? `· reference ${utr}` : "· we’ll confirm shortly",
    },
    paid: {
      bg: "bg-[#FEF2F2]",
      tone: "text-[#DC2626]",
      iconWrap: "bg-[#DC2626]",
      icon: <Check className="h-[17px] w-[17px] text-white" strokeWidth={3} />,
      title: "PAID",
      note: "payment received",
    },
    cod: {
      bg: "bg-[#FEF2F2]",
      tone: "text-[#DC2626]",
      iconWrap: "bg-[#DC2626]",
      icon: <Check className="h-[17px] w-[17px] text-white" strokeWidth={3} />,
      title: "CASH ON DELIVERY",
      note: `to hand to ${riderName ?? "the rider"} at your door`,
    },
  }[status];

  return (
    <div className={`mt-3 flex items-center gap-3.5 rounded-[16px] px-4 py-4 ${map.bg}`}>
      <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${map.iconWrap}`}>
        {map.icon}
      </span>
      <div className={`min-w-0 ${map.tone}`}>
        <div className="text-[12px] font-extrabold uppercase tracking-[0.12em]">{map.title}</div>
        <div className="mt-[5px] flex items-baseline gap-[7px]">
          <span className="text-[24px] font-extrabold leading-none tracking-[-0.03em]">
            {rupee(amount)}
          </span>
          <span className="text-[14px] leading-[1.3] opacity-85">{map.note}</span>
        </div>
      </div>
    </div>
  );
}

function PrimaryCta({
  choice,
  amount,
  upiOpts,
  busyCod,
  onCod,
}: {
  choice: Choice;
  amount: number;
  upiOpts: BuildUpiOpts;
  busyCod: boolean;
  onCod: () => void;
}) {
  const base =
    "mt-[18px] flex h-[54px] w-full items-center justify-center rounded-[14px] text-[16px] font-bold tracking-[0.01em]";

  if (choice === null) {
    return (
      <div className={`${base} bg-[#F4F6F4] text-[#A3AFA9]`}>Choose how you want to pay</div>
    );
  }
  if (choice === "cod") {
    return (
      <button type="button" onClick={onCod} disabled={busyCod} className={`${base} bg-[#DC2626] text-white`}>
        {busyCod ? "Confirming…" : "Confirm cash on delivery"}
      </button>
    );
  }
  const label = choice === "any" ? `Pay ${rupee(amount)} by UPI` : `Pay ${rupee(amount)} with ${appName(choice)}`;
  return (
    <a href={buildAppUpiUri(choice, upiOpts)} className={`${base} bg-[#DC2626] text-white`}>
      {label}
    </a>
  );
}

function appName(id: UpiApp): string {
  return (
    { gpay: "GPay", phonepe: "PhonePe", paytm: "Paytm", amazonpay: "Amazon Pay", cred: "CRED", any: "UPI" } as Record<
      UpiApp,
      string
    >
  )[id];
}
