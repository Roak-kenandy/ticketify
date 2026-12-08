"use client";

import * as React from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import axiosInterceptorInstance, { apiErrorMessage } from "@/lib/axios-interceptor";
import { buildQuery } from "@/lib/download";
import {
  formatQuantity,
  newSlipKey,
  type SerialUnitRow,
  type StockSummaryRow,
} from "@/lib/inventory";

export type RemoveTarget =
  | { kind: "holding"; row: StockSummaryRow; serialStatus: "WITH_SUPERVISOR" | "WITH_TECHNICIAN" }
  | { kind: "serial"; row: SerialUnitRow };

/** Removes a wrong entry from the caller's own stock, or from the store when the caller is inventory. */
export function RemoveStockDialog({
  target,
  onClose,
  onDone,
}: {
  target: RemoveTarget | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = React.useState("");
  const [quantity, setQuantity] = React.useState("");
  const [serials, setSerials] = React.useState<SerialUnitRow[]>([]);
  const [picked, setPicked] = React.useState<string[]>([]);
  const [loadingSerials, setLoadingSerials] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const key = React.useRef("");

  const holdingTarget = target?.kind === "holding" ? target : null;
  const holding = holdingTarget?.row ?? null;
  const serial = target?.kind === "serial" ? target.row : null;
  const serialized = Boolean(holding?.serialized || serial);

  React.useEffect(() => {
    if (!target) return;
    key.current = newSlipKey("rmv");
    setReason("");
    setQuantity(holding && !holding.serialized ? "" : "1");
    setPicked(serial ? [serial.serial_number] : []);
    setSerials([]);
    if (!holding?.serialized || !holdingTarget) return;
    const serialStatus = holdingTarget.serialStatus;
    setLoadingSerials(true);
    axiosInterceptorInstance
      .get<SerialUnitRow[]>(
        `/inventory/stock/serials${buildQuery({
          technician_ids: holding.technician_user_id,
          item_ids: holding.item_id,
          status: serialStatus,
        })}`,
      )
      .then((response) => setSerials(response.data ?? []))
      .catch(() => setSerials([]))
      .finally(() => setLoadingSerials(false));
  }, [target, holding, holdingTarget, serial]);

  function toggle(value: string) {
    setPicked((current) => (current.includes(value) ? current.filter((item) => item !== value) : [...current, value]));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!target) return;
    const why = reason.trim();
    if (why.length < 3) {
      toast.error("Enter a reason.");
      return;
    }
    const holderId =
      holding?.technician_user_id ??
      (serial?.status === "WITH_SUPERVISOR" || serial?.status === "WITH_TECHNICIAN" ? serial.technician_user_id : null);
    const itemId = holding?.item_id ?? serial?.item_id;
    if (!itemId) return;

    let lines: { item_id: string; quantity?: number; serial_numbers?: string[] }[];
    if (serialized) {
      const chosen = serial ? [serial.serial_number] : picked;
      if (!chosen.length) {
        toast.error("Choose the serial to remove.");
        return;
      }
      lines = [{ item_id: itemId, serial_numbers: chosen }];
    } else {
      const amount = Number(quantity);
      if (!(amount > 0) || (holding && amount > holding.in_hand)) {
        toast.error(holding ? `Enter a quantity up to ${formatQuantity(holding.in_hand, holding.uom)}.` : "Enter a quantity.");
        return;
      }
      lines = [{ item_id: itemId, quantity: amount }];
    }

    setBusy(true);
    try {
      await axiosInterceptorInstance.post("/inventory/stock/remove", {
        technician_user_id: holderId ?? undefined,
        reason: why,
        idempotency_key: key.current,
        lines,
      });
      toast.success("Removed");
      onDone();
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err, "Couldn't remove that stock."));
    } finally {
      setBusy(false);
    }
  }

  const title = serial
    ? serial.status === "WITH_TECHNICIAN"
      ? "Remove this serial from the technician"
      : serial.status === "WITH_SUPERVISOR"
        ? "Remove this serial"
        : "Remove this serial from the store"
    : "Remove stock";

  return (
    <Dialog open={target !== null} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              {holding
                ? `${holding.item_name} held by ${holding.technician_name}. The removal stays in the stock history.`
                : serial
                  ? `${serial.item_name} · ${serial.serial_number}. The removal stays in the stock history.`
                  : "The removal stays in the stock history."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            {holding?.serialized && (
              <div className="space-y-2">
                <Label>Serials</Label>
                {loadingSerials ? (
                  <p className="text-sm text-muted-foreground">Loading serials…</p>
                ) : serials.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No serials are in this stock.</p>
                ) : (
                  <ul className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-2">
                    {serials.map((unit) => (
                      <li key={unit.serial_number}>
                        <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-muted/60">
                          <input
                            type="checkbox"
                            className="size-4"
                            checked={picked.includes(unit.serial_number)}
                            onChange={() => toggle(unit.serial_number)}
                          />
                          <span className="font-mono text-xs">{unit.serial_number}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {holding && !holding.serialized && (
              <div className="space-y-1.5">
                <Label htmlFor="remove-qty">Quantity ({holding.uom})</Label>
                <Input
                  id="remove-qty"
                  inputMode="decimal"
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                  placeholder={`Up to ${holding.in_hand}`}
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="remove-reason">Reason</Label>
              <textarea
                id="remove-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Typed the wrong item"
                className="flex min-h-[80px] w-full rounded-md border border-input bg-card px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Remove
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
