import { timingSafeEqual } from "node:crypto";

/*
 * Vlot.AI-fork: Content Gap Analysis en Landing Page Builder als dienst voor Vlot Beheer.
 * Alle provider-sleutels staan in serveromgevingsvariabelen, nooit in de browser of in een
 * verzoek van buiten. Zonder VLOT_ADMIN_TOKEN bestaat /api/vlot niet.
 */
export type VlotConfig = {
  ai: { provider: string; apiKey: string; model?: string; baseUrl?: string };
  serp: { provider: string; apiKey: string; baseUrl?: string } | null;
  firecrawlKey?: string;
  taal: string;
  land: string;
};

const leeg = (s: string | undefined) => (s && s.trim() ? s.trim() : undefined);

export function vlotConfig(env: Record<string, string | undefined> = process.env): VlotConfig | null {
  const provider = leeg(env.VLOT_AI_PROVIDER);
  const apiKey = leeg(env.VLOT_AI_API_KEY) ?? "";
  if (!provider || (!apiKey && provider !== "ollama" && provider !== "custom")) return null;
  const serpProvider = leeg(env.VLOT_SERP_PROVIDER);
  return {
    ai: { provider, apiKey, model: leeg(env.VLOT_AI_MODEL), baseUrl: leeg(env.VLOT_AI_BASE_URL) },
    serp: serpProvider ? { provider: serpProvider, apiKey: leeg(env.VLOT_SERP_API_KEY) ?? "", baseUrl: leeg(env.VLOT_SERP_BASE_URL) } : null,
    firecrawlKey: leeg(env.VLOT_FIRECRAWL_KEY),
    taal: leeg(env.VLOT_TAAL) ?? "nl",
    land: leeg(env.VLOT_LAND) ?? "nl",
  };
}

export function geautoriseerd(header: string | null, env: Record<string, string | undefined> = process.env): boolean {
  const token = env.VLOT_ADMIN_TOKEN?.trim();
  if (!token || token.length < 32) return false;
  const gegeven = Buffer.from(header ?? "");
  const verwacht = Buffer.from(`Bearer ${token}`);
  return gegeven.length === verwacht.length && timingSafeEqual(gegeven, verwacht);
}

export const hostVan = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

/** Alleen http(s)-adressen van buiten; het scrapen zelf gaat nog door de beveiliging van OpenGSC. */
export function geldigeUrl(u: unknown): u is string {
  if (typeof u !== "string" || u.length > 2000) return false;
  try {
    const x = new URL(u);
    return x.protocol === "https:" || x.protocol === "http:";
  } catch {
    return false;
  }
}

/** Concurrenten uit de zoekresultaten: zonder de eigen site, zonder dubbele domeinen. */
export function kiesConcurrenten(resultaten: { url: string; position: number; title?: string }[], eigenUrl: string, aantal: number) {
  const eigen = hostVan(eigenUrl);
  const gezien = new Set<string>();
  const uit: { url: string; position: number; title?: string }[] = [];
  for (const r of [...resultaten].sort((a, b) => a.position - b.position)) {
    const h = hostVan(r.url);
    if (!h || h === eigen || gezien.has(h)) continue;
    gezien.add(h);
    uit.push(r);
    if (uit.length >= aantal) break;
  }
  return uit;
}
