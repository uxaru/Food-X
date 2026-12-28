import { supabaseAdmin } from "../supabase/server";
import type { Dish, DishCategory } from "./types";

export async function listDishes(includeArchived = false): Promise<Dish[]> {
  try {
    let q = supabaseAdmin()
      .from("dishes")
      .select("id, name, description, default_price, icon, category, archived")
      .order("category")
      .order("name");
    if (!includeArchived) q = q.eq("archived", false);
    const { data, error } = await q;
    if (error) {
      console.error("listDishes", error);
      return [];
    }
    return (data as Dish[]) ?? [];
  } catch (err) {
    console.warn("listDishes skipped:", (err as Error).message);
    return [];
  }
}

export type DishInput = {
  name: string;
  description?: string | null;
  default_price: number;
  icon?: string | null;
  category: DishCategory;
};

export async function createDish(input: DishInput) {
  const { data, error } = await supabaseAdmin().from("dishes").insert(input).select().single();
  if (error) throw error;
  return data as Dish;
}

export async function updateDish(id: string, input: Partial<DishInput> & { archived?: boolean }) {
  const { data, error } = await supabaseAdmin()
    .from("dishes")
    .update(input)
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data as Dish;
}
