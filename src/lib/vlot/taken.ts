import { randomUUID } from "node:crypto";
import { dbAny } from "@/lib/prisma";
import { flushProviderLog } from "@/lib/providerLog/log";
import { withCallContext } from "@/lib/providerLog/context";
import { genAnalysis, genLanding } from "@/lib/seo/generate";
import { runSerp } from "@/lib/seo/serp";
import { scrapeMany, type ScrapedPage } from "@/lib/seo/scrape";
import { kiesConcurrenten, type VlotConfig } from "./config";

/*
 * Analyses en briefings lopen op de achtergrond (een LLM-aanroep duurt minuten). Vlot Beheer
 * start een taak en haalt het resultaat op; het bewaart het resultaat zelf. Taken staan alleen
 * in het geheugen (24 uur): na een herstart is een lopende taak weg en meldt Vlot Beheer hem
 * als mislukt.
 */

export type Gebruik = { aanroepen: number; promptTokens: number; completionTokens: number; costUsd: number | null; serpAanroepen: number };
export type Taak = {
  id: string;
  soort: "analyse" | "briefing";
  status: "bezig" | "klaar" | "mislukt";
  gestart: string;
  klaar?: string;
  resultaat?: unknown;
  fout?: string;
  gebruik?: Gebruik;
};

const BEWAAR_MS = 24 * 3600_000;
const holder = globalThis as unknown as { vlotTaken?: Map<string, Taak> };
const taken = (holder.vlotTaken ??= new Map());

export const leesTaak = (id: string) => taken.get(id) ?? null;

function opruimen() {
  const grens = Date.now() - BEWAAR_MS;
  for (const [id, t] of taken) if (Date.parse(t.gestart) < grens) taken.delete(id);
}

/** Verbruik van één taak, uit de providerlog van OpenGSC (alleen wat providers zelf opgeven). */
async function gebruikVan(feature: string): Promise<Gebruik> {
  await flushProviderLog();
  const rijen: { provider: string; promptTokens: number | null; completionTokens: number | null; costUsd: number | null }[] =
    (await dbAny.providerCall?.findMany({ where: { feature }, select: { provider: true, promptTokens: true, completionTokens: true, costUsd: true } }).catch(() => [])) ?? [];
  const kosten = rijen.filter((r) => typeof r.costUsd === "number");
  return {
    aanroepen: rijen.length,
    promptTokens: rijen.reduce((t, r) => t + (r.promptTokens ?? 0), 0),
    completionTokens: rijen.reduce((t, r) => t + (r.completionTokens ?? 0), 0),
    costUsd: kosten.length ? kosten.reduce((t, r) => t + (r.costUsd ?? 0), 0) : null,
    serpAanroepen: 0,
  };
}

/**
 * Start een taak op de achtergrond. Wie een taak ophaalt, behandelt elke status behalve `bezig`
 * als definitief. Daarom wordt eerst het verbruik bepaald en gaan daarna status, resultaat en
 * verbruik in één keer op de taak, zonder `await` ertussen. `verbruik` is alleen voor de test
 * te vervangen.
 */
export function start(
  soort: Taak["soort"],
  werk: () => Promise<{ resultaat: unknown; serpAanroepen: number }>,
  verbruik: (feature: string) => Promise<Gebruik> = gebruikVan,
): Taak {
  opruimen();
  const taak: Taak = { id: randomUUID(), soort, status: "bezig", gestart: new Date().toISOString() };
  taken.set(taak.id, taak);
  const feature = `vlot:${taak.id}`;
  void withCallContext({ userId: null, feature, captureBodies: false }, async () => {
    try {
      const { resultaat, serpAanroepen } = await werk();
      // Lukt het opvragen van het verbruik niet, dan blijft de taak klaar, zonder verbruik.
      const gebruik = await verbruik(feature).then((g) => ({ ...g, serpAanroepen }), () => undefined);
      Object.assign(taak, { status: "klaar", resultaat, gebruik, klaar: new Date().toISOString() });
    } catch (e) {
      const gebruik = await verbruik(feature).catch(() => undefined);
      Object.assign(taak, { status: "mislukt", fout: e instanceof Error ? e.message : String(e), gebruik, klaar: new Date().toISOString() });
    }
  });
  return taak;
}

const alsInvoer = (p: ScrapedPage, positie: number) => ({
  position: positie,
  url: p.url,
  title: p.title || p.url,
  headings: p.headings,
  word_count: p.contentWords || p.wordCount,
  has_price_table: p.hasPriceTable,
  has_faq: p.hasFaq,
  text_sample: p.textSample,
});

async function concurrenten(c: VlotConfig, zoekwoord: string, eigenUrl: string, handmatig: string[], aantal: number) {
  if (handmatig.length) return { lijst: handmatig.map((url, i) => ({ url, position: i + 1 })), serpAanroepen: 0 };
  if (!c.serp) throw new Error("Geen zoekmachine-provider ingesteld (VLOT_SERP_PROVIDER); geef concurrenten zelf op.");
  const serp = await runSerp(c.serp.provider, c.serp.apiKey, zoekwoord, { gl: c.land, hl: c.taal, num: aantal + 5, baseUrl: c.serp.baseUrl });
  if (serp.error) throw new Error(`Zoekresultaten ophalen lukte niet (${serp.error}).`);
  return { lijst: kiesConcurrenten(serp.results, eigenUrl, aantal), serpAanroepen: 1 };
}

/** Content Gap Analysis: de pagina tegen de concurrenten voor dit zoekwoord. */
export function startAnalyse(c: VlotConfig, i: { url: string; zoekwoord: string; concurrenten: string[]; aantal: number }): Taak {
  return start("analyse", async () => {
    const { lijst, serpAanroepen } = await concurrenten(c, i.zoekwoord, i.url, i.concurrenten, i.aantal);
    if (!lijst.length) throw new Error("Geen concurrenten gevonden voor dit zoekwoord.");
    const paginas = await scrapeMany([i.url, ...lijst.map((x) => x.url)], c.firecrawlKey);
    const eigen = paginas.find((p) => p.url === i.url);
    if (!eigen?.ok || eigen.boilerplateOnly) throw new Error("De eigen pagina was niet te lezen.");
    const comp = lijst
      .map((x) => ({ x, p: paginas.find((p) => p.url === x.url) }))
      .filter((r) => r.p?.ok && !r.p.boilerplateOnly)
      .map((r) => alsInvoer(r.p!, r.x.position));
    if (!comp.length) throw new Error("Geen enkele concurrentpagina was te lezen.");
    const r = await genAnalysis({
      keyword: i.zoekwoord,
      targetPage: { url: i.url, title: eigen.title, meta: eigen.metaDescription, headings: eigen.headings, word_count: eigen.contentWords || eigen.wordCount, has_price_table: eigen.hasPriceTable, has_faq: eigen.hasFaq, text_sample: eigen.textSample },
      competitors: comp,
      language: c.taal,
      country: c.land,
      aiProvider: c.ai.provider,
      aiApiKey: c.ai.apiKey,
      model: c.ai.model,
      aiBaseUrl: c.ai.baseUrl,
      judge: false,
    });
    if (!r.ok) throw new Error(`Analyse mislukt: ${r.error}`);
    return {
      resultaat: { rapport: r.data, bronnen: comp.map((x) => ({ url: x.url, titel: x.title, positie: x.position })), pagina: { url: i.url, titel: eigen.title, koppen: eigen.headings } },
      serpAanroepen,
    };
  });
}

/** Landing Page Builder: briefing en conceptindeling voor een nieuwe dienstenpagina. */
export function startBriefing(c: VlotConfig, i: { zoekwoord: string; concurrenten: string[]; aantal: number }): Taak {
  return start("briefing", async () => {
    let competitors: ReturnType<typeof alsInvoer>[] | undefined;
    let serpAanroepen = 0;
    if (i.concurrenten.length || c.serp) {
      const { lijst, serpAanroepen: n } = await concurrenten(c, i.zoekwoord, "https://vlot.invalid/", i.concurrenten, i.aantal);
      serpAanroepen = n;
      const paginas = await scrapeMany(lijst.map((x) => x.url), c.firecrawlKey);
      competitors = lijst
        .map((x) => ({ x, p: paginas.find((p) => p.url === x.url) }))
        .filter((r) => r.p?.ok && !r.p.boilerplateOnly)
        .map((r) => alsInvoer(r.p!, r.x.position));
    }
    const r = await genLanding({
      keyword: i.zoekwoord,
      competitors,
      language: c.taal,
      country: c.land,
      generate: "tz_wireframe",
      structureMode: "serp",
      pageGoal: "commercial",
      aiProvider: c.ai.provider,
      aiApiKey: c.ai.apiKey,
      model: c.ai.model,
      aiBaseUrl: c.ai.baseUrl,
      judge: false,
      _autoFetched: true,
    });
    if (!r.ok) throw new Error(`Briefing mislukt: ${r.error}`);
    return { resultaat: { ...(r.data as object), bronnen: (competitors ?? []).map((x) => ({ url: x.url, titel: x.title, positie: x.position })) }, serpAanroepen };
  });
}
