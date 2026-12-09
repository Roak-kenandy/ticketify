import { Suspense } from "react";
import { HelpCenter } from "@/components/help/help-center";

export default function FieldHelpPage() {
  return (
    <Suspense fallback={<p className="p-4 text-sm text-gray2">Loading help…</p>}>
      <HelpCenter basePath="/field/help" />
    </Suspense>
  );
}
