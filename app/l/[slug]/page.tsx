import { notFound, redirect } from "next/navigation";
import { getMenuDetailBySlug } from "@/lib/db/menus";

export const dynamic = "force-dynamic";

export default async function ShortLinkPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const menu = await getMenuDetailBySlug(slug);
  if (!menu) notFound();
  redirect(`/menu/${menu.meal_type}/${menu.meal_date}`);
}
