"use client";

import * as React from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { BarcodeScanDialog } from "@/components/app/barcode-scan-dialog";
import { Badge } from "@/components/ui/badge";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import axiosInterceptorInstance, { apiErrorMessage } from "@/lib/axios-interceptor";
import { canonicalSerial, extractSerial, ponSerialsIn } from "@/lib/field/serial";
import {
  formatQuantity,
  newSlipKey,
  type InventoryItem,
  type SerialUnitRow,
  type StockSummaryRow,
  type StockTechnician,
} from "@/lib/inventory";
import { cn } from "@/lib/utils";
import { AddItemPicker } from "./add-item-picker";
import { NoticeLine, ScanField, SerialText, type Notice } from "./serial-scan";

type HeldItem = {
  id: string;
  name: string;
  uom: string;
  serialized: boolean;
  inHand: number;
  serials: string[];
};

type NewLine = { key: string; item: InventoryItem; quantity: string; serials: string[] };

type ReconcileLine = {
  item_id: string;
  item_name: string;
  quantity: number;
  uom: string;
  serial_number: string | null;
};

type ReconcileSlip = { batch_id: string; lines: ReconcileLine[] };

type ReconcileResult = {
  replayed: boolean;
  taken_back: ReconcileSlip | null;
  recorded: ReconcileSlip | null;
  removed: ReconcileSlip | null;
  unchanged: ReconcileLine[];
};

type Step = "edit" | "review" | "done";

function focusRow(serial: string) {
  window.setTimeout(() => {
    document.querySelector(`[data-serial="${CSS.escape(serial)}"]`)?.scrollIntoView({ block: "nearest" });
  }, 0);
}

function readSerial(raw: string) {
  const serial = ponSerialsIn(raw)[0] ?? extractSerial(raw) ?? canonicalSerial(raw);
  return serial.trim();
}

function recordRefusal(row: SerialUnitRow): string | null {
  if (row.status === "RETURNED") return null;
  if (row.status === "CONSUMED") {
    const ticket = row.sr_number ?? row.crm_ticket_id;
    return ticket
      ? `Serial ${row.serial_number} is already installed on SR ${ticket}.`
      : `Serial ${row.serial_number} is already installed on a service request.`;
  }
  if (row.status === "FAULTY") return `Serial ${row.serial_number} was returned as faulty.`;
  if (row.status === "WITH_SUPERVISOR") {
    return `Serial ${row.serial_number} is already with a supervisor. Use "Record return" to take it back first.`;
  }
  return `Serial ${row.serial_number} is already with a technician. Use "Record return" to take it back first.`;
}

function lineLabel(line: ReconcileLine) {
  return line.serial_number ? line.serial_number : formatQuantity(line.quantity, line.uom);
}

/** One supervisor visit: take unused good items back, and record stock the technician already has. */
export function ReconcileDialog({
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
  const [catalogue, setCatalogue] = React.useState<InventoryItem[]>([]);
  const [held, setHeld] = React.useState<HeldItem[] | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [takeSerials, setTakeSerials] = React.useState<string[]>([]);
  const [removeSerials, setRemoveSerials] = React.useState<string[]>([]);
  const [quantities, setQuantities] = React.useState<Record<string, string>>({});
  const [adds, setAdds] = React.useState<Record<string, string>>({});
  const [removes, setRemoves] = React.useState<Record<string, string>>({});
  const [extraSerials, setExtraSerials] = React.useState<Record<string, string[]>>({});
  const [reason, setReason] = React.useState("");
  const [added, setAdded] = React.useState<NewLine[]>([]);
  const [picking, setPicking] = React.useState<"item" | "serial" | null>(null);
  const [pendingSerial, setPendingSerial] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<Notice | null>(null);
  const [camera, setCamera] = React.useState(false);
  const [step, setStep] = React.useState<Step>("edit");
  const [result, setResult] = React.useState<ReconcileResult | null>(null);
  const [busy, setBusy] = React.useState(false);
  const slipKey = React.useRef("");

  React.useEffect(() => {
    if (!open) return;
    slipKey.current = newSlipKey("adj");
    setTechnician("");
    setHeld(null);
    setTakeSerials([]);
    setRemoveSerials([]);
    setQuantities({});
    setAdds({});
    setRemoves({});
    setExtraSerials({});
    setReason("");
    setAdded([]);
    setPicking(null);
    setPendingSerial(null);
    setNotice(null);
    setStep("edit");
    setResult(null);
    axiosInterceptorInstance
      .get<InventoryItem[]>("/inventory/items")
      .then((response) => setCatalogue((response.data ?? []).filter((item) => item.active !== false)))
      .catch(() => {
        setCatalogue([]);
        toast.error("Couldn't load the item list.");
      });
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    setTakeSerials([]);
    setRemoveSerials([]);
    setQuantities({});
    setAdds({});
    setRemoves({});
    setExtraSerials({});
    setReason("");
    setAdded([]);
    setPendingSerial(null);
    setNotice(null);
    setStep("edit");
    setHeld(null);
    if (!technician) return;
    setLoading(true);
    Promise.all([
      axiosInterceptorInstance.get<{ rows: StockSummaryRow[] }>(`/inventory/stock/summary?technician_ids=${technician}`),
      axiosInterceptorInstance.get<SerialUnitRow[]>(
        `/inventory/stock/serials?technician_ids=${technician}&status=WITH_TECHNICIAN`,
      ),
    ])
      .then(([summary, units]) =>
        setHeld(
          (summary.data.rows ?? [])
            .filter((row) => row.technician_user_id === technician && row.in_hand > 0)
            .map((row) => ({
              id: row.item_id,
              name: row.item_name,
              uom: row.uom,
              serialized: row.serialized,
              inHand: row.in_hand,
              serials: (units.data ?? [])
                .filter((unit) => unit.item_code === row.item_code)
                .map((unit) => unit.serial_number),
            })),
        ),
      )
      .catch(() => {
        setHeld([]);
        toast.error("Couldn't load what this technician holds.");
      })
      .finally(() => setLoading(false));
  }, [open, technician]);

  const techName = techs.find((tech) => tech.id === technician)?.name ?? "the technician";
  const takenQuantity = (item: HeldItem) => {
    const raw = quantities[item.id] ?? "";
    if (!raw.trim()) return 0;
    const value = Number(raw);
    return Number.isFinite(value) ? value : Number.NaN;
  };

  function markTakeBack(serial: string, reveal = false) {
    setRemoveSerials((list) => list.filter((value) => value !== serial));
    setTakeSerials((list) => (list.includes(serial) ? list : [...list, serial]));
    if (reveal) focusRow(serial);
  }

  function markRemove(serial: string) {
    setTakeSerials((list) => list.filter((value) => value !== serial));
    setRemoveSerials((list) => (list.includes(serial) ? list : [...list, serial]));
  }

  function amount(map: Record<string, string>, id: string) {
    const raw = map[id] ?? "";
    if (!raw.trim()) return 0;
    const value = Number(raw);
    return Number.isFinite(value) ? value : Number.NaN;
  }

  function setSplitQuantity(item: HeldItem, field: "take" | "add" | "remove", raw: string) {
    const write = (value: string) => {
      if (field === "take") setQuantities((current) => ({ ...current, [item.id]: value }));
      else if (field === "add") setAdds((current) => ({ ...current, [item.id]: value }));
      else setRemoves((current) => ({ ...current, [item.id]: value }));
    };
    if (raw.trim() === "") {
      write("");
      return;
    }
    if (!/^\d*\.?\d{0,2}$/.test(raw)) return;
    const value = Number(raw);
    if (field === "add" || raw === "." || !Number.isFinite(value)) {
      write(raw);
      return;
    }
    const other = field === "take" ? amount(removes, item.id) : amount(quantities, item.id);
    const cap = Math.max(0, item.inHand - (Number.isFinite(other) ? other : 0));
    write(value > cap ? String(cap) : raw);
  }

  function addRecordedSerial(item: InventoryItem, serial: string) {
    setAdded((lines) => {
      const existing = lines.find((line) => line.item.id === item.id);
      if (!existing) {
        return [...lines, { key: `${item.id}-${lines.length}`, item, quantity: "", serials: [serial] }];
      }
      if (existing.serials.includes(serial)) return lines;
      return lines.map((line) => (line.item.id === item.id ? { ...line, serials: [...line.serials, serial] } : line));
    });
    focusRow(serial);
  }

  function knownSerial(serial: string) {
    return (
      (held ?? []).some((item) => item.serials.includes(serial)) ||
      added.some((line) => line.serials.includes(serial)) ||
      Object.values(extraSerials).some((list) => list.includes(serial)) ||
      takeSerials.includes(serial) ||
      removeSerials.includes(serial)
    );
  }

  async function scan(raw: string, target?: InventoryItem) {
    const serial = readSerial(raw);
    if (!serial || !technician) return;
    if (knownSerial(serial)) {
      const heldItem = (held ?? []).find((item) => item.serials.includes(serial));
      if (heldItem) {
        markTakeBack(serial, true);
        setNotice({ ok: true, text: `Take back · ${heldItem.name} · ${serial}` });
      } else {
        setNotice({ ok: true, text: `${serial} is already on the list` });
      }
      return;
    }
    const local = (held ?? []).find((item) => item.serials.includes(serial));
    if (local) {
      markTakeBack(serial, true);
      setNotice({ ok: true, text: `Take back · ${local.name} · ${serial}` });
      return;
    }
    try {
      const { data } = await axiosInterceptorInstance.get<SerialUnitRow[]>(
        `/inventory/stock/serials?search=${encodeURIComponent(serial)}`,
      );
      const match = (data ?? []).find((row) => row.serial_number === serial);
      if (match?.status === "WITH_TECHNICIAN" && match.technician_user_id === technician) {
        setHeld((items) => {
          const current = items ?? [];
          const item = current.find((candidate) => candidate.id === match.item_id);
          if (!item) {
            return [
              ...current,
              {
                id: match.item_id,
                name: match.item_name,
                uom: "Unit",
                serialized: true,
                inHand: 1,
                serials: [serial],
              },
            ];
          }
          return current.map((candidate) =>
            candidate.id === item.id && !candidate.serials.includes(serial)
              ? { ...candidate, serials: [...candidate.serials, serial], inHand: candidate.inHand + 1 }
              : candidate,
          );
        });
        markTakeBack(serial, true);
        setNotice({ ok: true, text: `Take back · ${match.item_name} · ${serial}` });
        return;
      }
      if (match) {
        const refusal = recordRefusal(match);
        if (refusal) {
          setNotice({ ok: false, text: refusal });
          return;
        }
        if (target && match.item_id !== target.id) {
          setNotice({ ok: false, text: `Serial ${serial} belongs to ${match.item_name}.` });
          return;
        }
        const item = catalogue.find((candidate) => candidate.id === match.item_id);
        if (!item) {
          setNotice({ ok: false, text: `Serial ${serial} belongs to ${match.item_name}, which is not an active item.` });
          return;
        }
        addRecordedSerial(item, serial);
        setNotice({ ok: true, text: `New on them · ${item.name} · ${serial}` });
        return;
      }
    } catch {
      setNotice({ ok: false, text: "Couldn't check that serial. Try again." });
      return;
    }
    const chosen =
      target ??
      (added.filter((line) => line.item.serialized).length === 1
        ? added.find((line) => line.item.serialized)?.item
        : undefined);
    if (chosen) {
      addRecordedSerial(chosen, serial);
      setNotice({ ok: true, text: `New on them · ${chosen.name} · ${serial}` });
      return;
    }
    setPendingSerial(serial);
    setPicking("serial");
    setNotice({ ok: true, text: `${serial} is not on ${techName}. Choose the item it belongs to.` });
  }

  const takeLines = (held ?? []).flatMap((item) => {
    if (item.serialized) {
      const serials = takeSerials.filter((serial) => item.serials.includes(serial));
      return serials.length ? [{ item, serials, quantity: serials.length }] : [];
    }
    const quantity = takenQuantity(item);
    return quantity > 0 ? [{ item, serials: [] as string[], quantity }] : [];
  });
  const recordLines = [
    ...added.flatMap((line) => {
      if (line.item.serialized) {
        return line.serials.length ? [{ item: line.item, serials: line.serials, quantity: line.serials.length }] : [];
      }
      const quantity = Number(line.quantity);
      return quantity > 0 ? [{ item: line.item, serials: [] as string[], quantity }] : [];
    }),
    ...(held ?? []).flatMap((item) => {
      if (item.serialized) {
        const serials = extraSerials[item.id] ?? [];
        return serials.length
          ? [{ item: { ...item, consumption_uom: item.uom }, serials, quantity: serials.length }]
          : [];
      }
      const quantity = amount(adds, item.id);
      return quantity > 0 ? [{ item: { ...item, consumption_uom: item.uom }, serials: [] as string[], quantity }] : [];
    }),
  ];
  const removeLines = (held ?? []).flatMap((item) => {
    if (item.serialized) {
      const serials = removeSerials.filter((serial) => item.serials.includes(serial));
      return serials.length ? [{ item, serials, quantity: serials.length }] : [];
    }
    const quantity = amount(removes, item.id);
    return quantity > 0 ? [{ item, serials: [] as string[], quantity }] : [];
  });
  const overdrawn = (held ?? []).some((item) => {
    if (item.serialized) return false;
    const taken = takenQuantity(item);
    const removed = amount(removes, item.id);
    return taken + removed > item.inHand || Number.isNaN(taken) || Number.isNaN(removed) || Number.isNaN(amount(adds, item.id));
  });
  const changeCount = takeLines.length + recordLines.length + removeLines.length;

  function unchangedRows() {
    const rows: { name: string; detail: string }[] = [];
    for (const item of held ?? []) {
      if (item.serialized) {
        for (const serial of item.serials) {
          if (!takeSerials.includes(serial) && !removeSerials.includes(serial)) rows.push({ name: item.name, detail: serial });
        }
        continue;
      }
      const taken = takenQuantity(item);
      const removed = amount(removes, item.id);
      const left = item.inHand - (Number.isFinite(taken) ? taken : 0) - (Number.isFinite(removed) ? removed : 0);
      if (left > 0) rows.push({ name: item.name, detail: formatQuantity(left, item.uom) });
    }
    return rows;
  }

  function reviewError() {
    if (!technician) return "Choose the technician.";
    if (!changeCount) return "Choose something to take back, add, or remove.";
    if (overdrawn) return "Take back and remove together are more than they hold.";
    if (removeLines.length && reason.trim().length < 3) return "Enter a reason for removing this stock.";
    const heldSerials = new Set((held ?? []).flatMap((item) => item.serials));
    for (const line of added) {
      if (line.item.serialized) {
        for (const serial of line.serials) {
          if (heldSerials.has(serial) || takeSerials.includes(serial)) {
            return `Serial ${serial} is already with them. Use Take back.`;
          }
        }
      }
    }
    return null;
  }

  async function confirm() {
    const problem = reviewError();
    if (problem) {
      toast.error(problem);
      return;
    }
    setBusy(true);
    try {
      const { data } = await axiosInterceptorInstance.post<ReconcileResult>("/inventory/stock/reconcile", {
        technician_user_id: technician,
        idempotency_key: slipKey.current,
        ...(takeLines.length
          ? {
              take_back: takeLines.map((line) =>
                line.item.serialized
                  ? { item_id: line.item.id, serial_numbers: line.serials }
                  : { item_id: line.item.id, quantity: line.quantity },
              ),
            }
          : {}),
        ...(recordLines.length
          ? {
              record: recordLines.map((line) =>
                line.item.serialized
                  ? { item_id: line.item.id, serial_numbers: line.serials }
                  : { item_id: line.item.id, quantity: line.quantity },
              ),
            }
          : {}),
        ...(removeLines.length
          ? {
              remove: removeLines.map((line) =>
                line.item.serialized
                  ? { item_id: line.item.id, serial_numbers: line.serials }
                  : { item_id: line.item.id, quantity: line.quantity },
              ),
              reason: reason.trim(),
            }
          : {}),
      });
      setResult(data);
      setStep("done");
    } catch (error) {
      toast.error(apiErrorMessage(error, "Couldn't save that adjustment."));
    } finally {
      setBusy(false);
    }
  }

  const pickerOptions = catalogue
    .filter((item) => {
      if (picking === "serial") return item.serialized;
      if (added.some((line) => line.item.id === item.id)) return false;
      // An item already on them is adjusted on that row. Add item is only for something not recorded yet.
      if ((held ?? []).some((line) => line.id === item.id)) return false;
      return true;
    })
    .map((item) => ({
      id: item.id,
      label: item.name,
      code: item.code,
      group: item.category,
      serialized: item.serialized,
    }));

  const left = unchangedRows();
  const categoryOf = (id: string) => catalogue.find((item) => item.id === id)?.category || "—";
  const pendingChanges =
    takeSerials.length +
    removeSerials.length +
    (held ?? []).filter((item) => !item.serialized && (takenQuantity(item) > 0 || amount(adds, item.id) > 0 || amount(removes, item.id) > 0)).length +
    Object.values(extraSerials).reduce((sum, list) => sum + list.length, 0) +
    added.reduce((sum, line) => sum + (line.item.serialized ? line.serials.length : Number(line.quantity) > 0 ? 1 : 0), 0);
  const unitsInHand = (held ?? []).reduce((sum, item) => sum + item.inHand, 0);

  return (
    <>
      <Dialog open={open && !camera} onOpenChange={(next) => !next && !busy && onClose()}>
        <DialogContent className="flex h-[85dvh] max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-6xl flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="shrink-0 border-b px-5 py-3 pr-12">
            <DialogTitle>
              {step === "review" ? "Check before you confirm" : step === "done" ? "Adjustment saved" : "Adjust what a technician has"}
            </DialogTitle>
            <DialogDescription>
              {step === "edit"
                ? "Leave keeps an item with them. Take back puts unused good items on you. Add records more they already have. Remove deletes a wrong entry."
                : step === "review"
                  ? `These are the only changes for ${techName}.`
                  : result?.replayed
                    ? "This adjustment was already saved."
                    : `Saved for ${techName}.`}
            </DialogDescription>
          </DialogHeader>

          {step === "edit" && (
            <div className="flex shrink-0 items-end gap-4 border-b px-5 py-3">
              <div className="w-64 shrink-0 space-y-1">
                <Label>Technician</Label>
                <Select value={technician} onValueChange={setTechnician}>
                  <SelectTrigger aria-label="Technician" className="h-9">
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
              {technician && held && (
                <p className="pb-2 text-xs text-muted-foreground">
                  {held.length} item {held.length === 1 ? "type" : "types"}
                  <span aria-hidden> · </span>
                  {unitsInHand.toLocaleString("en-US", { maximumFractionDigits: 2 })} in hand
                  <span aria-hidden> · </span>
                  {pendingChanges} pending {pendingChanges === 1 ? "change" : "changes"}
                </p>
              )}
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-auto">
            {step === "edit" && (
              <div className="space-y-5 px-5 py-4">
                {technician && loading && (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading what they hold
                  </p>
                )}

                {technician && held && (
                  <section className="overflow-hidden rounded-lg border bg-card">
                    <header className="border-b bg-muted px-4 py-3">
                      <h3 className="text-base font-semibold leading-tight">With them now</h3>
                      <p className="mt-1 text-sm text-muted-foreground">Already recorded on this technician.</p>
                    </header>
                    {!held.length ? (
                      <p className="px-4 py-3 text-sm text-muted-foreground">Nothing is recorded on them yet.</p>
                    ) : (
                      <Table containerClassName="overflow-visible">
                        <TableHeader sticky>
                          <TableRow className="hover:bg-transparent">
                            <TableHead>Item</TableHead>
                            <TableHead>Category</TableHead>
                            <TableHead className="text-right">In hand</TableHead>
                            <TableHead>Take back</TableHead>
                            <TableHead>Add</TableHead>
                            <TableHead>Remove</TableHead>
                            <TableHead className="text-right">Remaining</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {held.map((item) => {
                            const taken = takenQuantity(item);
                            const removedQty = amount(removes, item.id);
                            const addedQty = amount(adds, item.id);
                            const takingSerials = item.serials.filter((serial) => takeSerials.includes(serial));
                            const removingSerials = item.serials.filter((serial) => removeSerials.includes(serial));
                            const remaining = item.serialized
                              ? item.serials.length - takingSerials.length - removingSerials.length
                              : item.inHand - (Number.isFinite(taken) ? taken : 0) - (Number.isFinite(removedQty) ? removedQty : 0);
                            const taking = item.serialized ? takingSerials.length > 0 : taken > 0;
                            const removing = item.serialized ? removingSerials.length > 0 : removedQty > 0;
                            const adding = !item.serialized && addedQty > 0;
                            return (
                              <React.Fragment key={item.id}>
                                <TableRow
                                  className={cn(
                                    taking
                                      ? "bg-warning/10 hover:bg-warning/15"
                                      : removing
                                        ? "bg-destructive/10 hover:bg-destructive/15"
                                        : adding && "bg-info/10 hover:bg-info/15",
                                  )}
                                >
                                  <TableCell className="py-1.5 font-medium">{item.name}</TableCell>
                                  <TableCell className="py-1.5 text-muted-foreground">{categoryOf(item.id)}</TableCell>
                                  <TableCell className="py-1.5 text-right tabular-nums">
                                    {formatQuantity(item.inHand, item.uom)}
                                  </TableCell>
                                  <TableCell className="py-1.5">
                                    {item.serialized ? (
                                      <span className="text-xs text-muted-foreground tabular-nums">
                                        {takingSerials.length} of {item.serials.length}
                                      </span>
                                    ) : (
                                      <Input
                                        aria-label={`Take back ${item.name}`}
                                        className="h-8 w-20 text-right tabular-nums"
                                        inputMode="decimal"
                                        value={quantities[item.id] ?? ""}
                                        placeholder="0"
                                        onChange={(event) => setSplitQuantity(item, "take", event.target.value)}
                                      />
                                    )}
                                  </TableCell>
                                  <TableCell className="py-1.5">
                                    {item.serialized ? (
                                      <span className="text-xs text-muted-foreground">—</span>
                                    ) : (
                                      <Input
                                        aria-label={`Add ${item.name}`}
                                        className="h-8 w-20 text-right tabular-nums"
                                        inputMode="decimal"
                                        value={adds[item.id] ?? ""}
                                        placeholder="0"
                                        onChange={(event) => setSplitQuantity(item, "add", event.target.value)}
                                      />
                                    )}
                                  </TableCell>
                                  <TableCell className="py-1.5">
                                    {item.serialized ? (
                                      <span className="text-xs text-muted-foreground tabular-nums">
                                        {removingSerials.length} of {item.serials.length}
                                      </span>
                                    ) : (
                                      <Input
                                        aria-label={`Remove ${item.name}`}
                                        className="h-8 w-20 text-right tabular-nums"
                                        inputMode="decimal"
                                        value={removes[item.id] ?? ""}
                                        placeholder="0"
                                        onChange={(event) => setSplitQuantity(item, "remove", event.target.value)}
                                      />
                                    )}
                                  </TableCell>
                                  <TableCell className="py-1.5 text-right tabular-nums">
                                    {formatQuantity(Math.max(0, remaining), item.uom)}
                                    {taking && (
                                      <Badge variant="warning" className="ml-2">
                                        Back to you
                                      </Badge>
                                    )}
                                    {removing && (
                                      <Badge variant="destructive" className="ml-2">
                                        Remove
                                      </Badge>
                                    )}
                                    {adding && (
                                      <Badge variant="info" className="ml-2">
                                        New on them
                                      </Badge>
                                    )}
                                  </TableCell>
                                </TableRow>
                                {item.serialized &&
                                  item.serials.map((serial) => {
                                    const serialTaking = takeSerials.includes(serial);
                                    const serialRemoving = removeSerials.includes(serial);
                                    return (
                                      <TableRow
                                        key={serial}
                                        data-serial={serial}
                                        className={cn(
                                          serialTaking
                                            ? "bg-warning/10 hover:bg-warning/15"
                                            : serialRemoving
                                              ? "bg-destructive/10 hover:bg-destructive/15"
                                              : "hover:bg-muted/40",
                                        )}
                                      >
                                        <TableCell className="py-1 pl-8">
                                          <SerialText serial={serial} />
                                        </TableCell>
                                        <TableCell className="py-1" />
                                        <TableCell className="py-1 text-right text-xs tabular-nums text-muted-foreground">1</TableCell>
                                        <TableCell className="py-1" colSpan={3}>
                                          <div
                                            role="radiogroup"
                                            aria-label={`What to do with ${serial}`}
                                            className="flex gap-3 text-xs"
                                          >
                                            <label className="flex items-center gap-1.5">
                                              <input
                                                type="radio"
                                                name={`serial-${serial}`}
                                                className="h-3.5 w-3.5"
                                                checked={!serialTaking && !serialRemoving}
                                                onChange={() => {
                                                  setTakeSerials((list) => list.filter((value) => value !== serial));
                                                  setRemoveSerials((list) => list.filter((value) => value !== serial));
                                                }}
                                              />
                                              Leave
                                            </label>
                                            <label className="flex items-center gap-1.5">
                                              <input
                                                type="radio"
                                                name={`serial-${serial}`}
                                                className="h-3.5 w-3.5"
                                                checked={serialTaking}
                                                onChange={() => markTakeBack(serial)}
                                              />
                                              Take back
                                            </label>
                                            <label className="flex items-center gap-1.5">
                                              <input
                                                type="radio"
                                                name={`serial-${serial}`}
                                                className="h-3.5 w-3.5"
                                                checked={serialRemoving}
                                                onChange={() => markRemove(serial)}
                                              />
                                              Remove
                                            </label>
                                          </div>
                                        </TableCell>
                                        <TableCell className="py-1 text-right text-xs">
                                          {serialTaking ? (
                                            <span className="text-warning">Back to you</span>
                                          ) : serialRemoving ? (
                                            <span className="text-destructive">Remove</span>
                                          ) : (
                                            <span className="text-muted-foreground">With them</span>
                                          )}
                                        </TableCell>
                                      </TableRow>
                                    );
                                  })}
                              </React.Fragment>
                            );
                          })}
                        </TableBody>
                      </Table>
                    )}
                    {removeLines.length > 0 && (
                      <div className="max-w-md space-y-1 border-t px-4 py-3">
                        <Label htmlFor="remove-reason">Reason for removing</Label>
                        <Input
                          id="remove-reason"
                          value={reason}
                          placeholder="Why this stock should be deleted"
                          onChange={(event) => setReason(event.target.value)}
                        />
                      </div>
                    )}
                  </section>
                )}

                {technician && (
                  <section className="overflow-hidden rounded-lg border bg-card">
                    <header className="border-b bg-muted px-4 py-3">
                      <h3 className="text-base font-semibold leading-tight">Not in the system</h3>
                      <p className="mt-1 text-sm text-muted-foreground">
                        Not recorded on them yet. Enter the serial or quantity here.
                      </p>
                    </header>
                    {added.length > 0 && (
                      <Table containerClassName="overflow-visible">
                        <TableHeader>
                          <TableRow className="hover:bg-transparent">
                            <TableHead>Item</TableHead>
                            <TableHead>Category</TableHead>
                            <TableHead>Quantity or serial</TableHead>
                            <TableHead className="w-24" />
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {added.map((line) => (
                            <React.Fragment key={line.key}>
                              <TableRow className="bg-info/10 hover:bg-info/15">
                                <TableCell className="py-1.5 font-medium">
                                  {line.item.name}{" "}
                                  <Badge variant="info" className="ml-1">
                                    New on them
                                  </Badge>
                                </TableCell>
                                <TableCell className="py-1.5 text-muted-foreground">{line.item.category || "—"}</TableCell>
                                <TableCell className="py-1.5">
                                  {line.item.serialized ? (
                                    <SerialEntry autoFocus={!line.serials.length} onAdd={(raw) => void scan(raw, line.item)} />
                                  ) : (
                                    <Input
                                      inputMode="decimal"
                                      value={line.quantity}
                                      className="h-8 w-28 text-right tabular-nums"
                                      aria-label={`Quantity for ${line.item.name}`}
                                      placeholder={line.item.consumption_uom}
                                      onChange={(event) =>
                                        setAdded((lines) =>
                                          lines.map((item) =>
                                            item.key === line.key ? { ...item, quantity: event.target.value } : item,
                                          ),
                                        )
                                      }
                                    />
                                  )}
                                </TableCell>
                                <TableCell className="py-1.5 text-right">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 px-2"
                                    onClick={() => setAdded((lines) => lines.filter((item) => item.key !== line.key))}
                                  >
                                    Remove
                                  </Button>
                                </TableCell>
                              </TableRow>
                              {line.item.serialized &&
                                line.serials.map((serial) => (
                                  <TableRow key={serial} data-serial={serial} className="bg-info/10 hover:bg-info/15">
                                    <TableCell className="py-1 pl-8">
                                      <SerialText serial={serial} />
                                    </TableCell>
                                    <TableCell className="py-1" />
                                    <TableCell className="py-1 text-xs text-info">New on them</TableCell>
                                    <TableCell className="py-1 text-right">
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        className="h-7 px-2"
                                        onClick={() =>
                                          setAdded((lines) =>
                                            lines.map((item) =>
                                              item.key === line.key
                                                ? { ...item, serials: item.serials.filter((value) => value !== serial) }
                                                : item,
                                            ),
                                          )
                                        }
                                      >
                                        Remove
                                      </Button>
                                    </TableCell>
                                  </TableRow>
                                ))}
                            </React.Fragment>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                    <div className="space-y-2 border-t px-4 py-3">
                      <AddItemPicker
                        open={picking === "item" || picking === "serial"}
                        onOpenChange={(next) => {
                          if (next) setPicking("item");
                          else {
                            setPicking(null);
                            if (picking === "serial") setPendingSerial(null);
                          }
                        }}
                        options={pickerOptions}
                        label={picking === "serial" && pendingSerial ? `Which item is ${pendingSerial}?` : "Add item"}
                        onPick={(id) => {
                          const item = catalogue.find((candidate) => candidate.id === id);
                          if (!item) return;
                          if (picking === "serial" && pendingSerial) {
                            const serial = pendingSerial;
                            setPendingSerial(null);
                            setPicking(null);
                            if ((held ?? []).some((candidate) => candidate.serials.includes(serial))) {
                              markTakeBack(serial, true);
                              setNotice({ ok: true, text: `Take back · ${item.name} · ${serial}` });
                              return;
                            }
                            addRecordedSerial(item, serial);
                            setNotice({ ok: true, text: `New on them · ${item.name} · ${serial}` });
                            return;
                          }
                          setAdded((lines) => [
                            ...lines,
                            { key: `${item.id}-${lines.length}`, item, quantity: "", serials: [] },
                          ]);
                          setPicking(null);
                        }}
                      />
                      <ScanField
                        id="reconcile-scan"
                        captureKeys
                        ponOnly={false}
                        disabled={busy}
                        onCamera={() => setCamera(true)}
                        onScan={(raw) => void scan(raw)}
                      />
                      <NoticeLine notice={notice} />
                    </div>
                  </section>
                )}
              </div>
            )}

            {step === "review" && (
              <div className="space-y-4 px-5 py-3">
                <ReviewTable
                  title="Back to you"
                  tone="warning"
                  empty="None"
                  rows={takeLines.flatMap((line) =>
                    line.item.serialized
                      ? line.serials.map((serial) => ({
                          key: serial,
                          item: line.item.name,
                          detail: serial,
                          note: "Back to you",
                        }))
                      : [
                          {
                            key: line.item.id,
                            item: line.item.name,
                            detail: formatQuantity(line.quantity, line.item.uom),
                            note: `Still with them: ${formatQuantity(line.item.inHand - line.quantity, line.item.uom)}`,
                          },
                        ],
                  )}
                />
                <ReviewTable
                  title="New on them"
                  tone="info"
                  empty="None"
                  note="Recorded on the technician. Not taken from you or from the store."
                  rows={recordLines.flatMap((line) =>
                    line.item.serialized
                      ? line.serials.map((serial) => ({
                          key: serial,
                          item: line.item.name,
                          detail: serial,
                          note: "New on them",
                        }))
                      : [
                          {
                            key: line.item.id,
                            item: line.item.name,
                            detail: formatQuantity(line.quantity, line.item.consumption_uom),
                            note: "New on them",
                          },
                        ],
                  )}
                />
                <ReviewTable
                  title="Remove"
                  tone="destructive"
                  empty="None"
                  note="Deleted from their stock. The removal stays in the history."
                  rows={removeLines.flatMap((line) =>
                    line.item.serialized
                      ? line.serials.map((serial) => ({
                          key: serial,
                          item: line.item.name,
                          detail: serial,
                          note: "Remove",
                        }))
                      : [
                          {
                            key: line.item.id,
                            item: line.item.name,
                            detail: formatQuantity(line.quantity, line.item.uom),
                            note: `Still with them: ${formatQuantity(line.item.inHand - line.quantity - (takeLines.find((taken) => taken.item.id === line.item.id)?.quantity ?? 0), line.item.uom)}`,
                          },
                        ],
                  )}
                />
                <ReviewTable
                  title={`Unchanged · ${left.length}`}
                  tone="neutral"
                  empty="None"
                  rows={left.map((row) => ({
                    key: `${row.name}-${row.detail}`,
                    item: row.name,
                    detail: row.detail,
                    note: "With them",
                  }))}
                />
              </div>
            )}

            {step === "done" && result && (
              <div className="space-y-4 px-5 py-3">
                <ResultBlock title="Taken back to you" tone="warning" lines={result.taken_back?.lines ?? []} />
                <ResultBlock title="Recorded on them" tone="info" lines={result.recorded?.lines ?? []} />
                <ResultBlock title="Removed" tone="destructive" lines={result.removed?.lines ?? []} />
                <ResultBlock title="Unchanged" tone="neutral" lines={result.unchanged} />
              </div>
            )}
          </div>

          <DialogFooter className="shrink-0 border-t bg-card px-5 py-3">
            {step === "edit" && (
              <>
                <Button type="button" variant="outline" onClick={onClose}>
                  Cancel
                </Button>
                <Button type="button" disabled={!changeCount || overdrawn || loading} onClick={() => setStep("review")}>
                  Review
                </Button>
              </>
            )}
            {step === "review" && (
              <>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setStep("edit")}>
                  Back
                </Button>
                <Button type="button" disabled={busy} onClick={() => void confirm()}>
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                  Confirm
                </Button>
              </>
            )}
            {step === "done" && (
              <Button
                type="button"
                onClick={() => {
                  onDone();
                  onClose();
                }}
              >
                Done
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <BarcodeScanDialog
        open={open && camera}
        title="Scan a serial"
        status={<NoticeLine notice={notice} />}
        onClose={() => setCamera(false)}
        onScanned={(serial) => void scan(serial)}
      />
    </>
  );
}

function SerialEntry({ onAdd, autoFocus }: { onAdd: (raw: string) => void; autoFocus?: boolean }) {
  const [value, setValue] = React.useState("");
  function commit() {
    const serial = value.trim();
    if (!serial) return;
    onAdd(serial);
    setValue("");
  }
  return (
    <Input
      value={value}
      autoFocus={autoFocus}
      className="h-8 max-w-xs font-mono text-xs uppercase placeholder:font-sans placeholder:normal-case"
      placeholder="Type the serial and press Enter"
      aria-label="Serial number"
      autoComplete="off"
      spellCheck={false}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        }
      }}
    />
  );
}

function ReviewTable({
  title,
  rows,
  tone,
  empty,
  note,
}: {
  title: string;
  rows: { key: string; item: string; detail: string; note: string }[];
  tone: "warning" | "info" | "neutral" | "destructive";
  empty: string;
  note?: string;
}) {
  const rowClass =
    tone === "warning"
      ? "bg-warning/10 hover:bg-warning/15"
      : tone === "info"
        ? "bg-info/10 hover:bg-info/15"
        : tone === "destructive"
          ? "bg-destructive/10 hover:bg-destructive/15"
          : "";
  return (
    <section>
      <h3 className="mb-1 text-sm font-medium">{title}</h3>
      {!rows.length ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <Table containerClassName="overflow-visible">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Item</TableHead>
              <TableHead>Quantity or serial</TableHead>
              <TableHead>After this</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.key} className={rowClass}>
                <TableCell className="py-1.5">{row.item}</TableCell>
                <TableCell className="py-1.5 font-mono text-xs">{row.detail}</TableCell>
                <TableCell className="py-1.5 text-xs text-muted-foreground">{row.note}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {note && rows.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
    </section>
  );
}

function ResultBlock({
  title,
  lines,
  tone,
}: {
  title: string;
  lines: ReconcileLine[];
  tone: "warning" | "info" | "neutral" | "destructive";
}) {
  const rowClass =
    tone === "warning"
      ? "bg-warning/10 hover:bg-warning/15"
      : tone === "info"
        ? "bg-info/10 hover:bg-info/15"
        : tone === "destructive"
          ? "bg-destructive/10 hover:bg-destructive/15"
          : "";
  return (
    <section>
      <h3 className="mb-1 text-sm font-medium">
        {title}
        {lines.length ? ` · ${lines.length}` : ""}
      </h3>
      {!lines.length ? (
        <p className="text-sm text-muted-foreground">None</p>
      ) : (
        <Table containerClassName="overflow-visible">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Item</TableHead>
              <TableHead>Quantity or serial</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((line, index) => (
              <TableRow key={`${line.item_id}-${line.serial_number ?? index}`} className={rowClass}>
                <TableCell className="py-1.5">{line.item_name}</TableCell>
                <TableCell className="py-1.5">
                  {line.serial_number ? <SerialText serial={line.serial_number} /> : lineLabel(line)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
