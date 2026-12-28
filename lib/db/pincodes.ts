import { supabaseAdmin } from "../supabase/server";

export type PincodeFee = {
  pincode: string;
  fee: number;
  default_rider_id: string | null;
};

export async function listPincodeFees(): Promise<PincodeFee[]> {
  try {
    const { data } = await supabaseAdmin()
      .from("pincode_fees")
      .select("pincode, fee, default_rider_id")
      .order("pincode");
    return (data as PincodeFee[]) ?? [];
  } catch {
    return [];
  }
}

export async function getPincodeFeesMap(): Promise<Record<string, number>> {
  const rows = await listPincodeFees();
  return Object.fromEntries(rows.map((r) => [r.pincode, Number(r.fee)]));
}

export async function upsertPincodeFee(input: {
  pincode: string;
  fee: number;
  default_rider_id?: string | null;
}) {
  const { error } = await supabaseAdmin().from("pincode_fees").upsert(input);
  if (error) throw error;
}

export async function deletePincodeFee(pincode: string) {
  const { error } = await supabaseAdmin().from("pincode_fees").delete().eq("pincode", pincode);
  if (error) throw error;
}

export async function logUnknownPincode(pincode: string, customerId: string | null) {
  try {
    await supabaseAdmin().from("unknown_pincode_attempts").insert({
      pincode,
      customer_id: customerId,
    });
  } catch {
    // best-effort
  }
}
