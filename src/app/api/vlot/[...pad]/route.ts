import { NextResponse } from "next/server";
import { geautoriseerd, geldigeUrl, vlotConfig } from "@/lib/vlot/config";
import { leesTaak, startAnalyse, startBriefing } from "@/lib/vlot/taken";

/*
 * Vlot Beheer → OpenGSC (alleen met Authorization: Bearer $VLOT_ADMIN_TOKEN; anders 404).
 *   POST /api/vlot/analyse   { url, zoekwoord, concurrenten?: string[], aantal?: 3..8 } → { taak }
 *   POST /api/vlot/briefing  { zoekwoord, concurrenten?: string[], aantal?: 3..8 }     → { taak }
 *   GET  /api/vlot/taken/{id}                                                          → { taak }
 * Provider-sleutels komen uit de omgeving van deze server (src/lib/vlot/config.ts).
 */
export const dynamic = "force-dynamic";

const json = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { "Cache-Control": "no-store" } });

const lijst = (v: unknown) => (Array.isArray(v) ? v.filter(geldigeUrl).slice(0, 8) : []);
const aantal = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? Math.min(8, Math.max(3, v)) : 5);
const tekst = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function GET(req: Request, { params }: { params: Promise<{ pad: string[] }> }) {
  if (!geautoriseerd(req.headers.get("authorization"))) return json({ fout: "Niet gevonden" }, 404);
  const { pad } = await params;
  if (pad[0] === "taken" && pad.length === 2) {
    const t = leesTaak(pad[1]);
    return t ? json({ taak: t }) : json({ fout: "Taak onbekend of verlopen" }, 404);
  }
  if (pad[0] === "stand" && pad.length === 1) {
    const c = vlotConfig();
    return json({ ai: Boolean(c), zoekmachine: Boolean(c?.serp) });
  }
  return json({ fout: "Niet gevonden" }, 404);
}

export async function POST(req: Request, { params }: { params: Promise<{ pad: string[] }> }) {
  if (!geautoriseerd(req.headers.get("authorization"))) return json({ fout: "Niet gevonden" }, 404);
  const { pad } = await params;
  const c = vlotConfig();
  if (!c) return json({ fout: "Geen AI-provider ingesteld (VLOT_AI_PROVIDER, VLOT_AI_API_KEY)." }, 503);
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const zoekwoord = tekst(b.zoekwoord, 200);
  if (!zoekwoord) return json({ fout: "Geef een zoekwoord." }, 400);
  if (pad[0] === "analyse" && pad.length === 1) {
    if (!geldigeUrl(b.url)) return json({ fout: "Geef een geldige pagina-URL." }, 400);
    return json({ taak: startAnalyse(c, { url: b.url, zoekwoord, concurrenten: lijst(b.concurrenten), aantal: aantal(b.aantal) }) }, 202);
  }
  if (pad[0] === "briefing" && pad.length === 1) {
    return json({ taak: startBriefing(c, { zoekwoord, concurrenten: lijst(b.concurrenten), aantal: aantal(b.aantal) }) }, 202);
  }
  return json({ fout: "Niet gevonden" }, 404);
}
