# OpenGSC voor Vlot.AI

Fork van [fenjo26/OpenGSC](https://github.com/fenjo26/OpenGSC) (MIT, copyright OpenGSC; zie
[LICENSE](LICENSE)). Gestart op upstream-commit `3fe982bf8e612eafdd25dd5ade60d4d89cab558b`.
`upstream` wijst naar de originele repository; bijwerken met `git fetch upstream && git merge upstream/main`.

## Gebruik

Vlot Beheer gebruikt alleen twee modules, als dienst voor het team (SEO-optimalisatie):
- **Content Gap Analysis** (`genAnalysis`): een bestaande pagina tegen de concurrenten voor een zoekwoord;
  aanbevelingen met de bron-URL's van de concurrenten.
- **Landing Page Builder** (`genLanding`, briefing + conceptindeling): een nieuwe dienstenpagina.

## Wat de fork toevoegt

| Bestand | |
| --- | --- |
| `src/lib/seo/scrape.ts` | geen terugval naar Crawl4AI of Firecrawl voor een adres dat de SSRF-controle weigert |
| `src/lib/vlot/config.ts` | provider-sleutels uit de serveromgeving, token-check, keuze van concurrenten |
| `src/lib/vlot/taken.ts` | SERP → scrapen → analyse/briefing op de achtergrond; verbruik uit de providerlog |
| `src/app/api/vlot/[...pad]/route.ts` | `POST /api/vlot/analyse`, `POST /api/vlot/briefing`, `GET /api/vlot/taken/{id}`, `GET /api/vlot/stand` |
| `src/proxy.ts` | `/api/vlot/` langs de sessie-poort (de route controleert zelf het token) |

Upstream stuurt provider-sleutels vanuit de browser mee. Via `/api/vlot` gebeurt dat nooit: de sleutels
staan alleen in de omgeving van deze server.

## Variabelen

| Variabele | |
| --- | --- |
| `VLOT_ADMIN_TOKEN` | minstens 32 tekens; zelfde waarde als `OPENGSC_ADMIN_TOKEN` in Vlot Beheer. Zonder: 404 |
| `VLOT_AI_PROVIDER`, `VLOT_AI_API_KEY`, `VLOT_AI_MODEL`, `VLOT_AI_BASE_URL` | AI-provider (bijv. `anthropic`, `openai`, `openrouter`) |
| `VLOT_SERP_PROVIDER`, `VLOT_SERP_API_KEY`, `VLOT_SERP_BASE_URL` | zoekresultaten (bijv. `serper`, `dataforseo`); zonder: concurrenten zelf opgeven |
| `VLOT_FIRECRAWL_KEY` | optioneel, terugval bij scrapen |
| `VLOT_TAAL`, `VLOT_LAND` | standaard `nl` |

Plus de gewone variabelen van OpenGSC (`DATABASE_URL`, `NEXTAUTH_SECRET`, `NEXTAUTH_URL`, Google-login).

## Kosten

Het verbruik per taak komt uit de providerlog van OpenGSC (`ProviderCall`): tokens, en kosten alleen als
de provider ze zelf opgeeft. Vlot Beheer reserveert vooraf een geschat bedrag per analyse en dwingt de
limieten af; deze dienst kent geen budget.

## Testen

```bash
npx tsx --test src/lib/vlot/*.test.ts src/lib/security/safeFetch.test.ts src/lib/seo/scrape.test.ts
```
