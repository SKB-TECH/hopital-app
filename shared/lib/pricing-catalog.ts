export function examServiceType(service: { category?: unknown; code?: unknown; sourceModule?: unknown }): "LABORATORY" | "IMAGING" | undefined {
  const category = String(service.category ?? "").trim().toUpperCase();
  const code = String(service.code ?? "").trim().toUpperCase();
  const source = String(service.sourceModule ?? "").trim().toUpperCase();
  if (code.startsWith("LAB:") || ["LABORATOIRE", "LABORATORY"].includes(category) || source === "LABORATORY") return "LABORATORY";
  if (code.startsWith("IMAGING:") || ["IMAGERIE", "IMAGING"].includes(category) || source === "IMAGING") return "IMAGING";
}
