"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import React from "react";
import { apiPatch } from "@/lib/field/api";
import { canWorkBothCompanies } from "@/lib/field/app";
import { cn } from "@/lib/field/cn";
import { showError } from "@/lib/field/notify";
import { readAccess } from "@/lib/permissions";
import { useSession } from "@/lib/field/session";

const COMPANIES = [
  { id: "MEDIANET", label: "Medianet" },
  { id: "OOREDOO", label: "Ooredoo" },
] as const;

/** Switches which company's tickets this technician is working. Hidden for one-company accounts. */
export function CompanySwitch({ tone = "light" }: { tone?: "light" | "on-primary" }) {
  const router = useRouter();
  const { token, user, updateUser } = useSession();
  const [busy, setBusy] = React.useState(false);
  const [ready, setReady] = React.useState(false);
  const technician = Boolean(readAccess()?.field_technician) && canWorkBothCompanies(user);

  React.useEffect(() => {
    setReady(technician);
  }, [technician]);

  if (!ready) return null;

  const current = user?.source === "OOREDOO" ? "OOREDOO" : "MEDIANET";

  async function choose(next: "MEDIANET" | "OOREDOO") {
    if (!token || busy || next === current) return;
    setBusy(true);
    try {
      const saved = (await apiPatch("/users/me/company", { source: next }, token)) as { source?: string };
      updateUser({ source: saved?.source ?? next });
      router.replace("/field");
    } catch (error) {
      showError(error instanceof Error ? error.message : "Couldn't switch company");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={cn(
        "flex items-center gap-1 rounded-full p-1",
        tone === "on-primary" ? "bg-white/15" : "bg-surface",
      )}
      role="radiogroup"
      aria-label="Working company"
    >
      {COMPANIES.map((company) => {
        const active = current === company.id;
        return (
          <button
            key={company.id}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={busy}
            onClick={() => void choose(company.id)}
            className={cn(
              "flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold disabled:cursor-wait",
              tone === "on-primary"
                ? active
                  ? "bg-white text-ink"
                  : "text-white/80 hover:text-white"
                : active
                  ? "bg-white text-ink shadow-sm"
                  : "text-gray2 hover:text-ink",
            )}
          >
            {busy && active ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {company.label}
          </button>
        );
      })}
    </div>
  );
}
