import { Suspense } from "react";
import { HelpCenter } from "@/components/help/help-center";

export default function HelpPage() {
  return (
    <Suspense fallback={<p className="p-8 text-sm text-muted-foreground">Loading help…</p>}>
      <HelpCenter basePath="/help" />
    </Suspense>
  );
}
