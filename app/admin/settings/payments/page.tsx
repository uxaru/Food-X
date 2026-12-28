import { redirect } from "next/navigation";

// UPI account management lives under the unified Payments page now —
// `/admin/payments?tab=settings`. Keep this URL as a redirect so existing
// bookmarks resolve.
export default function PaymentSettingsRedirect() {
  redirect("/admin/payments?tab=settings");
}
