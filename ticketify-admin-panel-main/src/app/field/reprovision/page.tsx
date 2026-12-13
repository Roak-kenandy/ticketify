"use client";

import { CheckCircle2, Loader2, RefreshCw, ScanLine, Search } from "lucide-react";
import React from "react";
import { IncaToolSwitch } from "@/components/field/inca-tool-switch";
import { ScreenHeader } from "@/components/field/shell/headers";
import SerialScanner from "@/components/field/ui/serial-scanner";
import { EmptyState, InlineBanner } from "@/components/field/ui/state-views";
import { apiGet, apiPost } from "@/lib/field/api";
import { cn } from "@/lib/field/cn";
import { fieldContainer } from "@/lib/field/layout";
import { shownOpticalLines } from "@/lib/field/optical-lines";
import { isValidSerial, normalizeSerial } from "@/lib/field/serial";
import { useSession } from "@/lib/field/session";
import type { OpticalReading, ProvisioningTransaction } from "@/types/field-workflow";

type Lookup = {
  serial: string;
  found: boolean;
  terminal_node_id: string | null;
  package: string | null;
  onu_serials: string[];
  olt: string | null;
  pon: string | null;
  device_type: string | null;
  registered: boolean;
  reading: OpticalReading | null;
};

const POLL_MS = 2000;

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-t border-borderlight py-2 text-sm first:border-t-0">
      <span className="text-gray2">{label}</span>
      <span className="text-right font-medium text-ink">{value || "—"}</span>
    </div>
  );
}

export default function ReprovisionPage() {
  const { token } = useSession();
  const [serial, setSerial] = React.useState("");
  const [scanning, setScanning] = React.useState(false);
  const [looking, setLooking] = React.useState(false);
  const [starting, setStarting] = React.useState(false);
  const [error, setError] = React.useState("");
  const [lookup, setLookup] = React.useState<Lookup | null>(null);
  const [run, setRun] = React.useState<ProvisioningTransaction | null>(null);

  const search = async (value: string) => {
    const next = normalizeSerial(value);
    if (!isValidSerial(next)) {
      setError("Enter a valid ONT serial number.");
      return;
    }
    setSerial(next);
    setLooking(true);
    setError("");
    setRun(null);
    try {
      const found: Lookup = await apiGet(
        `/provisioning/re-provision?serial=${encodeURIComponent(next)}`,
        token,
        { timeoutMs: 45_000 },
      );
      setLookup(found);
    } catch (err) {
      setLookup(null);
      setError(err instanceof Error ? err.message : "Couldn't find this ONT in INCA.");
    } finally {
      setLooking(false);
    }
  };

  const start = async () => {
    if (!lookup?.found) return;
    setStarting(true);
    setError("");
    try {
      const started: ProvisioningTransaction = await apiPost(
        "/provisioning/re-provision",
        { ont_serial: lookup.serial },
        token,
        { timeoutMs: 45_000 },
      );
      setRun(started);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start re-provision.");
    } finally {
      setStarting(false);
    }
  };

  const runId = run?.id;
  const runActive = Boolean(run?.in_progress);
  React.useEffect(() => {
    if (!runId || !runActive) return;
    const timer = setTimeout(async () => {
      try {
        const next: ProvisioningTransaction = await apiGet(
          `/provisioning/transactions/${runId}`,
          token,
          { silent: true },
        );
        setRun(next);
      } catch {
        setRun((current) => (current ? { ...current } : current));
      }
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [runId, runActive, run, token]);

  const optical = run?.result?.optical ?? null;
  const latestStep = run?.steps?.[run.steps.length - 1];

  return (
    <>
      <ScreenHeader title="Service Tools" subtitle="Signal check or re-provision" />
      <main className={cn(fieldContainer.narrow, "flex flex-col gap-4 p-4 pb-16")}>
        <IncaToolSwitch current="reprovision" />
        <form
          className="flex flex-col gap-3 rounded-lg border border-borderlight bg-white p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void search(serial);
          }}
        >
          <label htmlFor="reprovision-serial" className="text-sm font-semibold text-ink">
            ONT serial number
          </label>
          <div className="flex gap-2">
            <input
              id="reprovision-serial"
              className={cn("input flex-1 font-mono uppercase", error && !lookup && "border-error")}
              value={serial}
              onChange={(event) => {
                setSerial(event.target.value);
                setError("");
                setLookup(null);
                setRun(null);
              }}
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              placeholder="Scan or type serial"
              disabled={Boolean(run?.in_progress)}
            />
            <button
              type="button"
              onClick={() => setScanning(true)}
              aria-label="Scan serial"
              disabled={Boolean(run?.in_progress)}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md bg-primary disabled:opacity-50"
            >
              <ScanLine className="h-[22px] w-[22px] text-white" />
            </button>
          </div>
          {error ? <InlineBanner tone="error" message={error} /> : null}
          <button
            type="submit"
            disabled={looking || !serial.trim() || Boolean(run?.in_progress)}
            className="flex h-[52px] items-center justify-center gap-2 rounded-md bg-primary px-4 text-base font-semibold text-white disabled:opacity-50"
          >
            {looking ? <Loader2 className="h-5 w-5 animate-spin" /> : <Search className="h-5 w-5" />}
            {looking ? "Searching INCA…" : "Search ONT"}
          </button>
        </form>

        {lookup ? (
          <section className="flex flex-col gap-3 rounded-lg border border-borderlight bg-white p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="font-mono text-[15px] font-semibold text-ink">{lookup.serial}</p>
              <span
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-bold",
                  lookup.found ? "bg-success-bg text-success" : "bg-error-bg text-error",
                )}
              >
                {lookup.found ? "On a terminal node" : "Not ready"}
              </span>
            </div>
            {lookup.found ? (
              <>
                <Fact label="Terminal node" value={lookup.terminal_node_id} />
                <Fact label="Package" value={lookup.package} />
                <Fact label="ONT" value={lookup.onu_serials.join(", ") || lookup.serial} />
                <Fact label="Device type" value={lookup.device_type} />
                <Fact label="OLT / PON" value={[lookup.olt, lookup.pon].filter(Boolean).join(" · ")} />
                <Fact label="INCA record" value={lookup.registered ? "Registered" : "Not registered"} />
                {lookup.reading?.rx_dbm != null ? (
                  <Fact label="Current Rx" value={`${lookup.reading.rx_dbm} dBm`} />
                ) : null}
              </>
            ) : (
              <InlineBanner
                tone="warning"
                message="This serial is not on a terminal node with an optical device, so it cannot be re-provisioned."
              />
            )}
            {lookup.found && !run?.in_progress ? (
              <button
                type="button"
                onClick={() => void start()}
                disabled={starting}
                className="flex h-[52px] items-center justify-center gap-2 rounded-md bg-primary px-4 text-base font-semibold text-white disabled:opacity-50"
              >
                {starting ? <Loader2 className="h-5 w-5 animate-spin" /> : <RefreshCw className="h-5 w-5" />}
                {starting ? "Starting…" : run?.status === "FAILED" ? "Try again" : run ? "Start again" : "Start"}
              </button>
            ) : null}
          </section>
        ) : !looking ? (
          <EmptyState
            icon={RefreshCw}
            title="Re-provision an ONT"
            message="Search the serial on the ONT label. Start re-registers that device, waits until Todo is clear, then shows the optical level."
          />
        ) : null}

        {run ? (
          <section className="flex flex-col gap-3 rounded-lg border border-borderlight bg-white p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-semibold text-ink">{run.status_label}</p>
              {run.in_progress ? (
                <Loader2 className="h-4 w-4 animate-spin text-primary" />
              ) : run.status === "SUCCEEDED" ? (
                <CheckCircle2 className="h-4 w-4 text-success" />
              ) : null}
            </div>
            {latestStep ? <p className="text-sm text-gray2">{latestStep.message}</p> : null}
            {run.error_message ? <InlineBanner tone="error" message={run.error_message} /> : null}
            {optical ? (
              <div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-[40px] font-bold leading-none tabular-nums text-ink">
                    {optical.rx_dbm ?? "—"}
                  </span>
                  <span className="text-sm font-semibold text-gray2">dBm Rx</span>
                </div>
                {shownOpticalLines(optical.details).map((line) => (
                  <Fact key={line.label} label={line.label} value={line.value} />
                ))}
              </div>
            ) : null}
          </section>
        ) : null}
      </main>

      <SerialScanner
        visible={scanning}
        onClose={() => setScanning(false)}
        onScanned={(value) => {
          setScanning(false);
          void search(value);
        }}
      />
    </>
  );
}
