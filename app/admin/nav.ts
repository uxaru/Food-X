import type { AdminGrant } from "@/lib/grants";

export type NavLeaf = {
  href: string;
  label: string;
  emoji: string;
  /**
   * Required grant for sub-admins to see this entry. Omitted means
   * "full-admin only" — sub-admins never see it.
   */
  grant?: AdminGrant;
  /**
   * Bypass the grant check for any logged-in admin (full or sub).
   * Used for device-level setup screens (printer pairing, etc.) that
   * every admin needs access to regardless of their grant set.
   */
  anyAdmin?: boolean;
};
export type NavGroup = { label: string; emoji: string; children: NavLeaf[] };
export type NavEntry = NavLeaf | NavGroup;

export function isGroup(n: NavEntry): n is NavGroup {
  return "children" in n;
}

export const NAV: NavEntry[] = [
  { href: "/admin", label: "Today", emoji: "📋", grant: "today" },
  { href: "/admin/orders", label: "Orders", emoji: "🧾", grant: "billing" },
  { href: "/admin/kitchen", label: "Kitchen", emoji: "🍳", grant: "kitchen" },
  { href: "/admin/delivery", label: "Delivery", emoji: "🛵", grant: "delivery" },
  {
    label: "Master",
    emoji: "🗂",
    children: [
      { href: "/admin/riders", label: "Riders", emoji: "🚴", grant: "delivery_partners" },
      { href: "/admin/customers", label: "Customers", emoji: "👥", grant: "customers" },
      { href: "/admin/dishes", label: "Dishes", emoji: "🥗", grant: "items" },
      { href: "/admin/menu", label: "Campaigns", emoji: "📜", grant: "items" },
      { href: "/admin/pincodes", label: "Pincodes", emoji: "📍", grant: "delivery_partners" },
    ],
  },
  { href: "/admin/payments", label: "Payments", emoji: "💰", grant: "billing" },
  { href: "/admin/settings", label: "Settings", emoji: "⚙️", anyAdmin: true },
];

/**
 * Strip the NAV down to what a sub-admin with the given grants is allowed to
 * see. Full admins should pass `isFullAdmin = true` to get the unfiltered NAV.
 */
export function filterNav(grants: AdminGrant[], isFullAdmin: boolean): NavEntry[] {
  if (isFullAdmin) return NAV;
  const visible = (leaf: NavLeaf) =>
    leaf.anyAdmin === true || (leaf.grant !== undefined && grants.includes(leaf.grant));
  const out: NavEntry[] = [];
  for (const n of NAV) {
    if (isGroup(n)) {
      const kids = n.children.filter(visible);
      if (kids.length) out.push({ ...n, children: kids });
    } else if (visible(n)) {
      out.push(n);
    }
  }
  return out;
}
