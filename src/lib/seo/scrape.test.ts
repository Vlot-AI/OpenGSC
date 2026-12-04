// The fallbacks in scrape.ts (Crawl4AI, Firecrawl) fetch a URL themselves, without the address
// check `safeFetch` does. These tests pin down that a target the check refuses never reaches
// them, while an ordinary failure on an allowed target still does.
//
// Crawl4AI is a local stand-in server that counts what it receives; Firecrawl is never contacted
// for real, because every outgoing `fetch` is recorded and anything aimed at it is refused.

import assert from "node:assert/strict";
import dnsPromises from "node:dns/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, afterEach, before, mock, test } from "node:test";
import { scrapePage, scrapeStructure } from "./scrape";

const ENV_KEYS = ["CRAWL4AI_URL", "CRAWL4AI_TOKEN", "OPENGSC_ALLOW_PRIVATE_TARGETS"] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]));

const crawl4aiRequests: string[] = [];
const fetchedUrls: string[] = [];
let crawl4ai: http.Server;
let site: http.Server;
let sitePort = 0;

const MARKDOWN = `# Voorbeeldpagina\n\n## Een kop\n\n${"woord ".repeat(200)}`;

function listen(server: http.Server): Promise<number> {
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
}

before(async () => {
  crawl4ai = http.createServer((req, res) => {
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      crawl4aiRequests.push(body);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ markdown: MARKDOWN }));
    });
  });
  // A page that answers, but with too little content: directFetch gives up on it, the fallback may try.
  site = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<html><body>kort</body></html>");
  });
  const crawl4aiPort = await listen(crawl4ai);
  sitePort = await listen(site);
  process.env.CRAWL4AI_URL = `http://127.0.0.1:${crawl4aiPort}`;
  process.env.CRAWL4AI_TOKEN = "test";
  delete process.env.OPENGSC_ALLOW_PRIVATE_TARGETS;

  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    fetchedUrls.push(url);
    if (url.includes("firecrawl")) throw new Error("Firecrawl mag in deze test niet worden aangeroepen");
    return realFetch(input, init);
  });
});

afterEach(() => {
  crawl4aiRequests.length = 0;
  fetchedUrls.length = 0;
  delete process.env.OPENGSC_ALLOW_PRIVATE_TARGETS;
});

after(async () => {
  mock.restoreAll();
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  await new Promise(resolve => crawl4ai.close(resolve));
  await new Promise(resolve => site.close(resolve));
});

const INTERNAL = [
  "http://127.0.0.1/",
  "http://169.254.169.254/",
  "http://169.254.169.254/latest/meta-data/",
  "http://localhost:8080/admin",
  "http://[::1]/",
  "http://10.0.0.5/",
];

test("een intern adres gaat niet naar Crawl4AI of Firecrawl", async () => {
  for (const url of INTERNAL) {
    const page = await scrapePage(url, "test-firecrawl-key");
    assert.equal(page.ok, false, url);
    assert.equal(page.via, "failed", url);
    assert.equal(page.error, "private_address", url);
  }
  assert.deepEqual(crawl4aiRequests, []);
  assert.deepEqual(fetchedUrls, []);
});

test("ook de koppenstructuur haalt een intern adres niet via de terugval op", async () => {
  for (const url of INTERNAL) {
    const result = await scrapeStructure(url, "test-firecrawl-key");
    assert.equal(result.ok, false, url);
    assert.equal(result.error, "private_address", url);
  }
  assert.deepEqual(crawl4aiRequests, []);
  assert.deepEqual(fetchedUrls, []);
});

test("geen terugval voor wat de controle niet toestaat (protocol, inloggegevens)", async () => {
  for (const [url, code] of [
    ["file:///etc/passwd", "unsupported_protocol"],
    ["https://user:pass@example.com/", "credentials_not_allowed"],
    ["geen url", "invalid_url"],
  ]) {
    const page = await scrapePage(url, "test-firecrawl-key");
    assert.equal(page.ok, false, url);
    assert.equal(page.error, code, url);
  }
  assert.deepEqual(crawl4aiRequests, []);
  assert.deepEqual(fetchedUrls, []);
});

test("een naam die onderweg naar een intern adres wijst, gaat ook niet naar de terugval", async () => {
  // The first lookup (the check before anything is fetched) sees a public address, the second
  // one (directFetch itself) an internal one: what a redirect or a rebinding name looks like.
  let lookups = 0;
  const lookupMock = mock.method(dnsPromises, "lookup", async () => {
    lookups++;
    return [{ address: lookups === 1 ? "93.184.215.14" : "169.254.169.254", family: 4 }];
  });
  try {
    const page = await scrapePage("http://wisselt.voorbeeld/", "test-firecrawl-key");
    assert.equal(lookups >= 2, true, "de naam is twee keer opgezocht");
    assert.equal(page.ok, false);
    assert.equal(page.error, "private_address");
  } finally {
    lookupMock.mock.restore();
  }
  assert.deepEqual(crawl4aiRequests, []);
  assert.deepEqual(fetchedUrls, []);
});

test("een toegestaan adres dat om een andere reden faalt, gaat nog wel naar Crawl4AI", async () => {
  // The local stand-in site only counts as an allowed target with the instance opt-in; the point
  // is the reason it fails (too little content), not where it lives.
  process.env.OPENGSC_ALLOW_PRIVATE_TARGETS = "1";
  const url = `http://127.0.0.1:${sitePort}/dienst`;
  const page = await scrapePage(url);
  assert.equal(page.ok, true);
  assert.equal(page.via, "crawl4ai");
  assert.equal(crawl4aiRequests.length, 1);
  assert.equal(JSON.parse(crawl4aiRequests[0]).url, url);
});
