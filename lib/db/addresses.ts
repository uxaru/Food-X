import { supabaseAdmin } from "../supabase/server";

export type CustomerAddress = {
  id: string;
  customer_id: string;
  label: string;
  address: string;
  pincode: string;
  landmark: string | null;
  lat: number | null;
  lng: number | null;
  is_default: boolean;
  created_at: string;
};

export type AddressInput = {
  label: string;
  address: string;
  pincode: string;
  landmark?: string | null;
  lat?: number | null;
  lng?: number | null;
  is_default?: boolean;
};

export async function listAddresses(customerId: string): Promise<CustomerAddress[]> {
  try {
    const { data } = await supabaseAdmin()
      .from("customer_addresses")
      .select("*")
      .eq("customer_id", customerId)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: false });
    return ((data as CustomerAddress[] | null) ?? []) as CustomerAddress[];
  } catch {
    return [];
  }
}

export async function getAddress(
  id: string,
  customerId: string,
): Promise<CustomerAddress | null> {
  try {
    const { data } = await supabaseAdmin()
      .from("customer_addresses")
      .select("*")
      .eq("id", id)
      .eq("customer_id", customerId)
      .maybeSingle();
    return (data as CustomerAddress | null) ?? null;
  } catch {
    return null;
  }
}

export async function createAddress(
  customerId: string,
  input: AddressInput,
): Promise<CustomerAddress> {
  const sb = supabaseAdmin();
  // If marking new address as default, clear any existing default first.
  if (input.is_default) {
    await sb
      .from("customer_addresses")
      .update({ is_default: false })
      .eq("customer_id", customerId)
      .eq("is_default", true);
  } else {
    // Auto-default if this is the customer's first address.
    const { count } = await sb
      .from("customer_addresses")
      .select("id", { count: "exact", head: true })
      .eq("customer_id", customerId);
    if ((count ?? 0) === 0) input = { ...input, is_default: true };
  }

  const { data, error } = await sb
    .from("customer_addresses")
    .insert({
      customer_id: customerId,
      label: input.label,
      address: input.address,
      pincode: input.pincode,
      landmark: input.landmark ?? null,
      lat: input.lat ?? null,
      lng: input.lng ?? null,
      is_default: input.is_default ?? false,
    })
    .select()
    .single();
  if (error) throw error;
  return data as CustomerAddress;
}

export async function updateAddress(
  id: string,
  customerId: string,
  patch: Partial<AddressInput>,
): Promise<CustomerAddress> {
  const sb = supabaseAdmin();
  if (patch.is_default === true) {
    await sb
      .from("customer_addresses")
      .update({ is_default: false })
      .eq("customer_id", customerId)
      .eq("is_default", true)
      .neq("id", id);
  }
  const { data, error } = await sb
    .from("customer_addresses")
    .update(patch)
    .eq("id", id)
    .eq("customer_id", customerId)
    .select()
    .single();
  if (error) throw error;
  return data as CustomerAddress;
}

export async function deleteAddress(id: string, customerId: string): Promise<void> {
  const sb = supabaseAdmin();
  // Find the deletion candidate to know if it was the default.
  const { data: existing } = await sb
    .from("customer_addresses")
    .select("id, is_default")
    .eq("id", id)
    .eq("customer_id", customerId)
    .maybeSingle();
  if (!existing) return;
  const wasDefault = (existing as { is_default: boolean }).is_default;

  const { error } = await sb
    .from("customer_addresses")
    .delete()
    .eq("id", id)
    .eq("customer_id", customerId);
  if (error) throw error;

  // If the deleted one was the default, promote the most-recent remaining address.
  if (wasDefault) {
    const { data: next } = await sb
      .from("customer_addresses")
      .select("id")
      .eq("customer_id", customerId)
      .order("created_at", { ascending: false })
      .limit(1);
    const nextId = (next as { id: string }[] | null)?.[0]?.id;
    if (nextId) {
      await sb.from("customer_addresses").update({ is_default: true }).eq("id", nextId);
    }
  }
}

export async function setDefaultAddress(id: string, customerId: string): Promise<void> {
  const sb = supabaseAdmin();
  await sb
    .from("customer_addresses")
    .update({ is_default: false })
    .eq("customer_id", customerId)
    .eq("is_default", true);
  const { error } = await sb
    .from("customer_addresses")
    .update({ is_default: true })
    .eq("id", id)
    .eq("customer_id", customerId);
  if (error) throw error;
}
