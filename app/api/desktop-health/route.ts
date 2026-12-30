export const dynamic = "force-dynamic";

export function GET() {
  const proof = process.env.DOCLYN_DESKTOP_RUNTIME_PROOF;
  if (!proof) return new Response(null, { status: 404 });
  return new Response(proof, { headers: { "Cache-Control": "no-store" } });
}
