# Leadhood repo rules

Leadhood is the hackathon edition of VentaIQ: an AI agent that finds businesses ready to buy,
built on Scrapingdog's APIs. This repo is a standalone copy. It has no production servers.

## Safety
- Never connect to VentaIQ's servers, databases or deploys. Use only the local stack in
  `docker-compose.yml` (Postgres on `localhost:5433`, Redis on `localhost:6379`).
- Keys come only from env (`backend/.env`, see `backend/.env.example`) or the org's Prospecting
  settings: `SCRAPINGDOG_API_KEY`, `ANTHROPIC_API_KEY`. Never hard-code, log, return to the
  frontend or commit them.
- `LEADHOOD_DEMO_MODE=true` serves Scrapingdog calls from the response cache only.

## App text
- User-facing strings are English. Other languages come from the i18n files
  (`frontend/src/i18n/app/*.ts`, `frontend/public/i18n/<language>.json`).
- The product name users see is "Leadhood". Code module names stay as they are.

## Prospecting / Scrapingdog
- Provider clients live in `backend/src/modules/prospecting/providers/` and throw `ProviderError`
  (`provider-error.ts`). Scrapingdog endpoints are in `scrapingdog.client.ts`; check each one
  against https://www.scrapingdog.com/documentation/ before changing it.
- DB changes are new Drizzle migrations in `backend/src/core/database/migrations/`.

## Checks
- Run the spec files you touched (`cd backend && npx jest <files>`) and
  `npx tsc --noEmit -p tsconfig.json` in `backend` and `frontend`.
