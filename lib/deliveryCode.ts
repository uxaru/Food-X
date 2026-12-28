export function deliveryCode(riderName: string | null, pincode: string | null): string {
  const ridr =
    (riderName ?? "")
      .replace(/[^A-Za-z]/g, "")
      .toUpperCase()
      .slice(0, 3) || "???";
  const zone = (pincode ?? "").replace(/\D/g, "").slice(-3) || "000";
  return `FX-${ridr}-${zone}`;
}
