import assert from "node:assert/strict";
import test from "node:test";
import { leesTaak, start, type Gebruik } from "./taken";

// Wie een taak ophaalt, behandelt elke status behalve `bezig` als definitief. Een taak mag dus pas
// klaar of mislukt zijn als het verbruik er ook al op staat.

const GEBRUIK: Gebruik = { aanroepen: 2, promptTokens: 1200, completionTokens: 300, costUsd: 0.01, serpAanroepen: 0 };

/** Een verbruik-opvraging die pas antwoordt als de test dat zegt. */
function uitgesteldVerbruik() {
  let gevraagd = false;
  let geef: (g: Gebruik) => void = () => {};
  let weiger: (e: Error) => void = () => {};
  const verbruik = () => {
    gevraagd = true;
    return new Promise<Gebruik>((resolve, reject) => { geef = resolve; weiger = reject; });
  };
  return { verbruik, gevraagd: () => gevraagd, geef: (g: Gebruik) => geef(g), weiger: (e: Error) => weiger(e) };
}

async function wachtTot(voorwaarde: () => boolean) {
  for (let i = 0; i < 1000 && !voorwaarde(); i++) await new Promise((r) => setImmediate(r));
  assert.ok(voorwaarde(), "voorwaarde werd niet waar");
}

test("klaar: de status wisselt pas als het verbruik bekend is, en dan in één keer", async () => {
  const v = uitgesteldVerbruik();
  const taak = start("analyse", async () => ({ resultaat: { rapport: "ok" }, serpAanroepen: 1 }), v.verbruik);
  await wachtTot(v.gevraagd);
  // Het werk is af, het verbruik nog niet: de taak is dan nog bezig, zonder resultaat.
  assert.equal(leesTaak(taak.id)?.status, "bezig");
  assert.equal(leesTaak(taak.id)?.resultaat, undefined);

  v.geef(GEBRUIK);
  await wachtTot(() => leesTaak(taak.id)?.status !== "bezig");
  const t = leesTaak(taak.id)!;
  assert.equal(t.status, "klaar");
  assert.deepEqual(t.resultaat, { rapport: "ok" });
  assert.deepEqual(t.gebruik, { ...GEBRUIK, serpAanroepen: 1 });
  assert.ok(t.klaar);
});

test("mislukt: ook dan staat het verbruik er al bij zodra de status wisselt", async () => {
  const v = uitgesteldVerbruik();
  const taak = start("briefing", async () => { throw new Error("AI-aanroep mislukt"); }, v.verbruik);
  await wachtTot(v.gevraagd);
  assert.equal(leesTaak(taak.id)?.status, "bezig");

  v.geef(GEBRUIK);
  await wachtTot(() => leesTaak(taak.id)?.status !== "bezig");
  const t = leesTaak(taak.id)!;
  assert.equal(t.status, "mislukt");
  assert.equal(t.fout, "AI-aanroep mislukt");
  assert.deepEqual(t.gebruik, GEBRUIK);
});

test("lukt het verbruik niet, dan blijft een geslaagde taak klaar (zonder verbruik)", async () => {
  const v = uitgesteldVerbruik();
  const taak = start("analyse", async () => ({ resultaat: { rapport: "ok" }, serpAanroepen: 1 }), v.verbruik);
  await wachtTot(v.gevraagd);
  v.weiger(new Error("providerlog niet bereikbaar"));
  await wachtTot(() => leesTaak(taak.id)?.status !== "bezig");
  const t = leesTaak(taak.id)!;
  assert.equal(t.status, "klaar");
  assert.deepEqual(t.resultaat, { rapport: "ok" });
  assert.equal(t.gebruik, undefined);
});

test("mislukt en ook geen verbruik: de taak is mislukt, zonder verbruik", async () => {
  const v = uitgesteldVerbruik();
  const taak = start("analyse", async () => { throw new Error("geen concurrenten"); }, v.verbruik);
  await wachtTot(v.gevraagd);
  v.weiger(new Error("providerlog niet bereikbaar"));
  await wachtTot(() => leesTaak(taak.id)?.status !== "bezig");
  const t = leesTaak(taak.id)!;
  assert.equal(t.status, "mislukt");
  assert.equal(t.fout, "geen concurrenten");
  assert.equal(t.gebruik, undefined);
});
