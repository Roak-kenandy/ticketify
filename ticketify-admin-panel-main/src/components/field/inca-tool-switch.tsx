"use client";

import Link from "next/link";
import { cn } from "@/lib/field/cn";

/** Signal check and re-provision share the Service Tools menu entry. */
export function IncaToolSwitch({ current }: { current: "signal" | "reprovision" }) {
  const items = [
    { href: "/field/signal", id: "signal" as const, label: "Signal check" },
    { href: "/field/reprovision", id: "reprovision" as const, label: "Re-provision" },
  ];
  return (
    <div className="grid grid-cols-2 gap-1 rounded-lg bg-surface p-1">
      {items.map((item) => {
        const selected = item.id === current;
        return (
          <Link
            key={item.id}
            href={item.href}
            className={cn(
              "flex h-10 items-center justify-center rounded-md text-sm font-semibold",
              selected ? "bg-white text-primary shadow-sm" : "text-gray2",
            )}
            aria-current={selected ? "page" : undefined}
          >
            {item.label}
          </Link>
        );
      })}
    </div>
  );
}
