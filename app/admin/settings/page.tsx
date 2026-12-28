import Link from "next/link";
import { pageGuardAnyAdmin } from "../_guards";

export const dynamic = "force-dynamic";

const ITEMS = [
  {
    href: "/admin/settings/printer",
    title: "Printer",
    desc: "Pair a Bluetooth thermal printer (Everycom EC-58B etc.) for one-tap order printing.",
    emoji: "🖨️",
  },
];

export default async function SettingsPage() {
  await pageGuardAnyAdmin();
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <p className="text-sm text-muted-foreground">
        Device-level setup that lives on this browser. UPI account management
        moved into <Link href="/admin/payments" className="font-medium text-foreground underline">Payments → Collections → UPI accounts</Link>.
      </p>
      <ul className="space-y-2">
        {ITEMS.map((it) => (
          <li key={it.href}>
            <Link
              href={it.href}
              className="flex items-start gap-3 rounded-lg border border-border bg-white p-4 transition hover:border-brand-green/40 hover:bg-brand-green/5"
            >
              <span className="text-2xl leading-none">{it.emoji}</span>
              <div>
                <div className="font-medium text-foreground">{it.title}</div>
                <div className="text-sm text-muted-foreground">{it.desc}</div>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
