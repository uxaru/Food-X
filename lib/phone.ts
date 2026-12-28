/**
 * Indian mobile number normalisation.
 *
 * Admin forms used to keep the FIRST 10 digits of whatever was typed. Pasting a
 * number straight off a contact card ("+91 98765 01234") therefore stored
 * "9198765012" — a plausible-looking 10-digit number belonging to nobody, with
 * no warning. That is how a real customer became unsearchable and un-callable.
 *
 * Keep the LAST 10 digits instead, after stripping the country/trunk prefix.
 * The login form has always done this; these helpers make every entry point
 * agree with it.
 */

/** Digits only, prefix stripped, or null when it isn't a 10-digit mobile. */
export function normalizeIndianMobile(raw: string): string | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  let n = digits;
  // "+91 xxxxxxxxxx" / "0091xxxxxxxxxx"
  if (n.length > 10 && n.startsWith("0091")) n = n.slice(4);
  if (n.length === 12 && n.startsWith("91")) n = n.slice(2);
  // STD trunk prefix "0xxxxxxxxxx"
  if (n.length === 11 && n.startsWith("0")) n = n.slice(1);
  if (n.length !== 10) return null;
  // Indian mobiles start 6-9. Rejects landlines and junk that happens to be 10 long.
  if (!/^[6-9]\d{9}$/.test(n)) return null;
  return n;
}

/**
 * What to keep in the input while someone is still typing. Permissive enough to
 * paste a +91 number (normalisation happens on submit) but bounded.
 */
export function phoneInputValue(raw: string): string {
  return (raw ?? "").replace(/[^\d+\s-]/g, "").slice(0, 18);
}
