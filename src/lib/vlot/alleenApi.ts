/*
 * Vlot.AI-fork: de schakelaar VLOT_ALLEEN_API. Staat hij aan (`1` of `true`), dan is van deze
 * server alleen /api/vlot/ bereikbaar. Elk ander pad krijgt een 404 in src/proxy.ts, vóór de
 * sessie-poort. Dat geldt ook voor de paden die anders zonder sessie open staan: inloggen,
 * /api/auth, deelpagina's, de widget, MCP en de extensie-API. Standaard staat hij uit en
 * verandert er niets.
 *
 * Dit bestand blijft zonder imports: src/proxy.ts laadt het bij elk verzoek.
 */

type Omgeving = Record<string, string | undefined>;

export function alleenApi(env: Omgeving = process.env): boolean {
  const waarde = (env.VLOT_ALLEEN_API ?? "").trim().toLowerCase();
  return waarde === "1" || waarde === "true";
}

/** Het enige dat open blijft. Er is geen health-route; komt die er, dan hoort hij hier bij. */
const open = (pad: string) => pad.startsWith("/api/vlot/");

/** Of dit pad dicht is: alleen met VLOT_ALLEEN_API aan, en dan alles behalve /api/vlot/. */
export function dichtBijAlleenApi(pad: string, env: Omgeving = process.env): boolean {
  return alleenApi(env) && !open(pad);
}
