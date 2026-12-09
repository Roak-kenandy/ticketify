"use client";

import * as React from "react";
import { toast } from "sonner";
import { Download, FileSpreadsheet, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import axiosInterceptorInstance, { apiErrorMessage } from "@/lib/axios-interceptor";
import { downloadFile } from "@/lib/download";

export type OntPreviewRow = {
  row: number;
  item_code: string;
  item_id: string | null;
  item_name: string | null;
  serial: string | null;
  ok: boolean;
  error: string | null;
};

export type OntPreview = { rows: OntPreviewRow[]; valid: number; invalid: number };

/** Excel path for issuing many ONTs. Preview only; issuing still uses the normal slip. */
export function OntBulkPanel({
  preview,
  busy,
  onPreview,
  onDropInvalid,
}: {
  preview: OntPreview | null;
  busy: boolean;
  onPreview: (preview: OntPreview) => void;
  onDropInvalid: () => void;
}) {
  const [reading, setReading] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);

  async function upload(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      toast.error("Use an Excel .xlsx file. Download the template if you need one.");
      return;
    }
    const body = new FormData();
    body.append("file", file);
    setReading(true);
    try {
      const { data } = await axiosInterceptorInstance.post<OntPreview>("/inventory/stock/issue/ont-file", body);
      onPreview(data);
    } catch (error) {
      toast.error(apiErrorMessage(error, "Couldn't read that file."));
    } finally {
      setReading(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          One row per ONT. The file is checked before anything is added to your stock.
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() =>
            downloadFile(
              "/inventory/stock/issue/ont-template",
              "ont-issue-template.xlsx",
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            ).catch(() => toast.error("Couldn't download the template."))
          }
        >
          <Download className="h-4 w-4" />
          Download template
        </Button>
      </div>
      <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed bg-muted/30 px-4 py-6 text-center hover:bg-muted/50">
        {reading ? <Loader2 className="h-5 w-5 animate-spin" /> : <FileSpreadsheet className="h-5 w-5 text-muted-foreground" />}
        <span className="text-sm font-medium">{reading ? "Checking the file…" : "Choose an Excel file"}</span>
        <span className="text-xs text-muted-foreground">.xlsx, up to 500 ONTs</span>
        <input
          ref={input}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="sr-only"
          disabled={busy || reading}
          onChange={(event) => upload(event.target.files?.[0])}
        />
      </label>
      {preview && (
        <div className="space-y-2">
          <p className="text-sm">
            <span className="font-medium">{preview.valid} ready</span>
            {preview.invalid > 0 && <span className="text-destructive"> · {preview.invalid} need a fix</span>}
          </p>
          <div className="max-h-56 overflow-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/80 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-2 py-1.5 font-medium">Row</th>
                  <th className="px-2 py-1.5 font-medium">Item</th>
                  <th className="px-2 py-1.5 font-medium">Serial</th>
                  <th className="px-2 py-1.5 font-medium">Check</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr key={`${row.row}-${row.serial ?? "blank"}`} className={row.ok ? "" : "bg-destructive/5"}>
                    <td className="px-2 py-1.5 tabular-nums">{row.row}</td>
                    <td className="px-2 py-1.5">{row.item_name ?? row.item_code}</td>
                    <td className="px-2 py-1.5 font-mono text-xs">{row.serial ?? "—"}</td>
                    <td className="px-2 py-1.5">{row.ok ? "Ready" : row.error}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.invalid > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">Fix those rows and upload the file again, or leave them out.</p>
              <Button type="button" variant="outline" size="sm" onClick={onDropInvalid}>
                Leave problem rows out
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
