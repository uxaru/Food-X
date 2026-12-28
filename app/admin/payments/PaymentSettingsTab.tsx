import type { UpiAccount } from "@/lib/upiVpa";
import { VpaCapacityPanel } from "./VpaCapacityPanel";
import { PaymentSettingsView } from "../settings/payments/PaymentSettingsView";

export function PaymentSettingsTab({
  accounts,
  dailyLimit,
  vpaTotals,
}: {
  accounts: UpiAccount[];
  dailyLimit: number;
  vpaTotals: Record<string, number>;
}) {
  // Show only active accounts in the today-capacity panel; the management
  // table below shows all accounts including inactive ones.
  const activeAccounts = accounts.filter((a) => a.active);
  return (
    <div className="space-y-5">
      <VpaCapacityPanel accounts={activeAccounts} totals={vpaTotals} limit={dailyLimit} />
      <PaymentSettingsView initialAccounts={accounts} initialLimit={dailyLimit} />
    </div>
  );
}
