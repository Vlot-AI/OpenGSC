import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { NextRequest, type NextFetchEvent } from "next/server";
import proxy from "../../proxy";
import { alleenApi, dichtBijAlleenApi } from "./alleenApi";

// VLOT_ALLEEN_API: met de schakelaar aan is alleen /api/vlot/ bereikbaar, ook vóór de sessie-poort
// en de publieke uitzonderingen in src/proxy.ts. Standaard uit, en dan verandert er niets.

const AAN = { VLOT_ALLEEN_API: "1" };
const UIT = {};

// Alles wat OpenGSC zonder sessie openzet, plus de gewone app en de bestanden in de root.
const ANDERE_PADEN = [
  "/", "/login", "/login/", "/api/auth/signin", "/api/auth/callback/google", "/api/auth/session",
  "/dashboard", "/site/abc", "/api/seo/scrape", "/api/gsc/health",
  "/share/abc/def", "/share/report/abc", "/api/reports/share/abc", "/embed/widget",
  "/api/public/audit", "/api/ext/pages", "/api/mcp", "/api/mcp/x", "/api/indexer/webhook",
  "/join", "/api/team/accept", "/.well-known/oauth-protected-resource",
  "/api/seo/scrape?shareToken=x", "/manifest.webmanifest", "/sw.js", "/icons/icon-192.png",
  "/robots.txt", "/logo.svg", "/favicon.ico", "/_next/image",
  "/api/vlot", "/api/vlotx/stand", "/API/VLOT/stand",
];

const ENV_KEYS = ["VLOT_ALLEEN_API", "NEXTAUTH_SECRET"] as const;
const bewaard = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

before(() => {
  // withAuth weigert te werken zonder geheim; dit is een testwaarde, geen echte sleutel.
  process.env.NEXTAUTH_SECRET = "alleen-voor-deze-test";
});

after(() => {
  for (const k of ENV_KEYS) {
    if (bewaard[k] === undefined) delete process.env[k];
    else process.env[k] = bewaard[k];
  }
});

const roep = (pad: string) =>
  proxy(new NextRequest(new URL(pad, "http://localhost:3000")), undefined as unknown as NextFetchEvent);

test("de schakelaar staat standaard uit en gaat alleen aan met 1 of true", () => {
  assert.equal(alleenApi(UIT), false);
  assert.equal(alleenApi({ VLOT_ALLEEN_API: "" }), false);
  assert.equal(alleenApi({ VLOT_ALLEEN_API: "0" }), false);
  assert.equal(alleenApi({ VLOT_ALLEEN_API: "nee" }), false);
  assert.equal(alleenApi(AAN), true);
  assert.equal(alleenApi({ VLOT_ALLEEN_API: " TRUE " }), true);
});

test("met de schakelaar aan is alleen /api/vlot/ open", () => {
  for (const pad of ["/api/vlot/stand", "/api/vlot/analyse", "/api/vlot/taken/123"]) {
    assert.equal(dichtBijAlleenApi(pad, AAN), false, pad);
  }
  for (const pad of ANDERE_PADEN) {
    assert.equal(dichtBijAlleenApi(new URL(pad, "http://x").pathname, AAN), true, pad);
  }
});

test("met de schakelaar uit is niets dicht", () => {
  for (const pad of ANDERE_PADEN) assert.equal(dichtBijAlleenApi(new URL(pad, "http://x").pathname, UIT), false, pad);
});

test("proxy, schakelaar aan: 404 voor alles behalve /api/vlot/, vóór de sessie-poort", async () => {
  process.env.VLOT_ALLEEN_API = "1";
  try {
    for (const pad of ANDERE_PADEN) {
      const res = await roep(pad);
      assert.equal(res?.status, 404, pad);
    }
    // /api/vlot/ gaat zoals voorheen door de poort, die het doorlaat; de route controleert het token.
    const res = await roep("/api/vlot/stand");
    assert.equal(res?.status, 200);
    assert.equal(res?.headers.get("x-middleware-next"), "1");
  } finally {
    delete process.env.VLOT_ALLEEN_API;
  }
});

test("proxy, schakelaar uit: alles werkt zoals voorheen", async () => {
  delete process.env.VLOT_ALLEEN_API;
  // Wat vroeger buiten de matcher viel, gaat ongemoeid door.
  for (const pad of ["/login", "/api/auth/signin", "/robots.txt", "/logo.svg", "/favicon.ico", "/_next/image"]) {
    const res = await roep(pad);
    assert.equal(res?.headers.get("x-middleware-next"), "1", pad);
  }
  // De publieke uitzonderingen en /api/vlot/ mogen zonder sessie door.
  for (const pad of ["/api/vlot/stand", "/api/mcp", "/share/abc/def", "/api/public/audit", "/join"]) {
    const res = await roep(pad);
    assert.equal(res?.headers.get("x-middleware-next"), "1", pad);
  }
  // De rest vraagt nog steeds om in te loggen.
  for (const pad of ["/", "/dashboard", "/api/seo/scrape"]) {
    const res = await roep(pad);
    assert.equal(res?.status, 307, pad);
    assert.match(res?.headers.get("location") ?? "", /\/api\/auth\/signin/, pad);
  }
});
