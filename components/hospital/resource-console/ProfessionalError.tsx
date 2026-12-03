"use client";

import { AlertCircle } from "lucide-react";
import { userErrorMessage } from "@/shared/lib/http/user-error";

export function ProfessionalError({ message }: { message: string }) {
  return (
    <div role="alert" className="mb-6 flex items-start gap-3 rounded-lg border border-destructive/30 bg-card p-4">
      <AlertCircle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden="true" />
      <p className="text-sm font-medium text-foreground">{userErrorMessage(message)}</p>
    </div>
  );
}
