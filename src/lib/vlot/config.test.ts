import { test } from "node:test";
import assert from "node:assert/strict";
import { geautoriseerd, geldigeUrl, kiesConcurrenten, vlotConfig } from "./config";

test("zonder of met een kort token is /api/vlot dicht", () => {
  assert.equal(geautoriseerd("Bearer x", {}), false);
  assert.equal(geautoriseerd("Bearer kort", { VLOT_ADMIN_TOKEN: "kort" }), false);
  const t = "a".repeat(40);
  assert.equal(geautoriseerd(`Bearer ${t}`, { VLOT_ADMIN_TOKEN: t }), true);
  assert.equal(geautoriseerd(`Bearer ${t}x`, { VLOT_ADMIN_TOKEN: t }), false);
});

test("provider-sleutels alleen uit de serveromgeving", () => {
  assert.equal(vlotConfig({}), null);
  assert.equal(vlotConfig({ VLOT_AI_PROVIDER: "openai" }), null, "zonder sleutel geen AI");
  const c = vlotConfig({ VLOT_AI_PROVIDER: "anthropic", VLOT_AI_API_KEY: "k", VLOT_SERP_PROVIDER: "serper", VLOT_SERP_API_KEY: "s" });
  assert.equal(c?.ai.provider, "anthropic");
  assert.equal(c?.serp?.provider, "serper");
  assert.equal(c?.taal, "nl");
});

test("concurrenten: zonder eigen site en zonder dubbele domeinen", () => {
  const r = kiesConcurrenten(
    [
      { url: "https://www.bakkera.nl/", position: 1 },
      { url: "https://a.nl/x", position: 2 },
      { url: "https://a.nl/y", position: 3 },
      { url: "https://b.nl/", position: 4 },
      { url: "https://c.nl/", position: 5 },
    ],
    "https://bakkera.nl/brood",
    2,
  );
  assert.deepEqual(r.map((x) => x.url), ["https://a.nl/x", "https://b.nl/"]);
});

test("alleen http(s)-adressen", () => {
  assert.equal(geldigeUrl("https://a.nl/"), true);
  assert.equal(geldigeUrl("file:///etc/passwd"), false);
  assert.equal(geldigeUrl("javascript:alert(1)"), false);
});
