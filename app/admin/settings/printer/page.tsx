import { pageGuardAnyAdmin } from "../../_guards";
import { PrinterClient } from "@/components/printer/PrinterClient";

export const dynamic = "force-dynamic";

export default async function PrinterSettingsPage() {
  await pageGuardAnyAdmin();
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <h1 className="text-2xl font-semibold">Printer</h1>
      <p className="text-sm text-muted-foreground">
        Pair a Bluetooth thermal printer once. Order prints will go to it directly — no print
        dialog. Only works on Chrome (Android or desktop). The Everycom EC-58B is a Bluetooth
        Classic device; pairing here only works if your unit exposes a BLE service.
      </p>
      <PrinterClient />
    </div>
  );
}
