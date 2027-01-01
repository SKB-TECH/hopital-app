"use client";

import { useState } from "react";
import { Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function PrintReceptionTicket({ appointmentId }: { appointmentId?: string }) {
  const [printing, setPrinting] = useState(false);

  async function print() {
    const desktop = (window as Window & { doclynEmbedded?: {
      printReceptionTicket(id?: string): Promise<boolean>;
    } }).doclynEmbedded;
    if (!desktop || printing) return;
    setPrinting(true);
    try {
      await desktop.printReceptionTicket(appointmentId);
    } catch {
      toast.error("Impossible d’imprimer le ticket depuis cette copie locale.");
    } finally {
      setPrinting(false);
    }
  }

  return <Button type="button" variant="outline" size="sm" disabled={printing} onClick={() => void print()}>
    <Printer className="size-4" aria-hidden />Imprimer le ticket
  </Button>;
}
