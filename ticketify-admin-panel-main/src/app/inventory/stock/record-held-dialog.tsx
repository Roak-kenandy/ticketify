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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import axiosInterceptorInstance, { apiErrorMessage } from "@/lib/axios-interceptor";
import { newSlipKey, type InventoryItem, type StockTechnician } from "@/lib/inventory";
import { AddItemPicker } from "./add-item-picker";

type Line = { key: string; item: InventoryItem; quantity: string; serials: string };

/** Records items a technician already holds. Nothing is taken from the supervisor's stock. */
export function RecordHeldDialog({
  open,
  technicians,
  onClose,
  onDone,
}: {
  open: boolean;
  technicians: StockTechnician[];
  onClose: () => void;
  onDone: () => void;
}) {
  const techs = technicians.filter((holder) => holder.kind === "TECHNICIAN");
  const [technician, setTechnician] = React.useState("");
  const [items, setItems] = React.useState<InventoryItem[]>([]);
  const [lines, setLines] = React.useState<Line[]>([]);
  const [picking, setPicking] = React.useState(false);
  const [notes, setNotes] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const key = React.useRef("");

  React.useEffect(() => {
    if (!open) return;
    key.current = newSlipKey("hld");
    setTechnician("");
    setLines([]);
    setPicking(false);
    setNotes("");
    axiosInterceptorInstance
      .get<InventoryItem[]>("/inventory/items")
      .then((response) => setItems((response.data ?? []).filter((item) => item.active !== false)))
      .catch(() => {
        setItems([]);
        toast.error("Couldn't load the item list.");
      });
  }, [open]);

  const picked = new Set(lines.map((line) => line.item.id));
  const options = items
    .filter((item) => !picked.has(item.id))
    .map((item) => ({
      id: item.id,
      label: item.name,
      code: item.code,
      group: item.category,
      serialized: item.serialized,
    }));

  function update(id: string, patch: Partial<Line>) {
    setLines((current) => current.map((line) => (line.key === id ? { ...line, ...patch } : line)));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!technician) {
      toast.error("Choose the technician.");
      return;
    }
    if (!lines.length) {
      toast.error("Add an item.");
      return;
    }
    const payload: { item_id: string; quantity?: number; serial_numbers?: string[] }[] = lines.map((line) => {
      if (line.item.serialized) {
        const serials = line.serials
          .split(/[\s,]+/)
          .map((value) => value.trim())
          .filter(Boolean);
        return { item_id: line.item.id, serial_numbers: serials };
      }
      return { item_id: line.item.id, quantity: Number(line.quantity) };
    });
    if (
      payload.some((line) =>
        line.serial_numbers !== undefined ? line.serial_numbers.length === 0 : !(Number(line.quantity) > 0),
      )
    ) {
      toast.error("Enter a serial or a quantity for every item.");
      return;
    }
    setBusy(true);
    try {
      await axiosInterceptorInstance.post("/inventory/stock/record-held", {
        technician_user_id: technician,
        notes: notes.trim() || undefined,
        idempotency_key: key.current,
        lines: payload,
      });
      toast.success("Recorded on the technician's stock");
      onDone();
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err, "Couldn't record that stock."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="max-w-lg">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Record stock the technician already has</DialogTitle>
            <DialogDescription>
              Adds an ONT or another item onto the technician. It does not come out of your stock.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-1.5">
              <Label>Technician</Label>
              <Select value={technician} onValueChange={setTechnician}>
                <SelectTrigger aria-label="Technician">
                  <SelectValue placeholder="Choose a technician" />
                </SelectTrigger>
                <SelectContent>
                  {techs.map((tech) => (
                    <SelectItem key={tech.id} value={tech.id}>
                      {tech.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {lines.map((line) => (
              <div key={line.key} className="space-y-1.5 rounded-md border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">{line.item.name}</p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}
                  >
                    Remove
                  </Button>
                </div>
                {line.item.serialized ? (
                  <textarea
                    value={line.serials}
                    onChange={(event) => update(line.key, { serials: event.target.value })}
                    placeholder="One serial number per line"
                    aria-label={`Serials for ${line.item.name}`}
                    className="flex min-h-[72px] w-full rounded-md border border-input bg-card px-3 py-2 font-mono text-xs shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                ) : (
                  <Input
                    inputMode="decimal"
                    value={line.quantity}
                    onChange={(event) => update(line.key, { quantity: event.target.value })}
                    placeholder={`Quantity (${line.item.consumption_uom})`}
                    aria-label={`Quantity for ${line.item.name}`}
                  />
                )}
              </div>
            ))}
            <AddItemPicker
              open={picking}
              onOpenChange={setPicking}
              options={options}
              label="Add an item"
              onPick={(id) => {
                const item = items.find((candidate) => candidate.id === id);
                if (!item) return;
                setLines((current) => [...current, { key: `${item.id}-${current.length}`, item, quantity: "", serials: "" }]);
                setPicking(false);
              }}
            />
            <div className="space-y-1.5">
              <Label htmlFor="held-notes">Note</Label>
              <Input
                id="held-notes"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Optional. For example, already on the van"
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Record
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
