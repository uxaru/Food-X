/**
 * UPI deep-link helpers. Each Indian UPI app registers its own custom URI
 * scheme on Android; on iOS only the generic `upi://` works reliably.
 *
 * Schemes per app:
 *   - Google Pay (Tez): tez://upi/pay
 *   - PhonePe:          phonepe://pay
 *   - Paytm:            paytmmp://pay
 *   - Amazon Pay:       amazonpay://pay
 *   - CRED, BHIM, any:  upi://pay (system chooser)
 */
export type UpiApp = "gpay" | "phonepe" | "paytm" | "amazonpay" | "cred" | "any";

const SCHEME: Record<UpiApp, string> = {
  gpay: "tez://upi/pay",
  phonepe: "phonepe://pay",
  paytm: "paytmmp://pay",
  amazonpay: "amazonpay://pay",
  cred: "upi://pay",
  any: "upi://pay",
};

export type BuildUpiOpts = {
  vpa: string;
  payeeName: string;
  amount: number;
  note: string;
  txnRef: string;
};

function upiQuery(opts: BuildUpiOpts): string {
  const params = new URLSearchParams({
    pa: opts.vpa,
    pn: opts.payeeName,
    am: opts.amount.toFixed(2),
    cu: "INR",
    tn: opts.note.slice(0, 50),
    tr: opts.txnRef.slice(0, 35),
  });
  return params.toString();
}

export function buildAppUpiUri(app: UpiApp, opts: BuildUpiOpts): string {
  return `${SCHEME[app]}?${upiQuery(opts)}`;
}

export function buildUpiUri(opts: BuildUpiOpts): string {
  return buildAppUpiUri("any", opts);
}
