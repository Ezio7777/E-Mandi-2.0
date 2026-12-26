# E-Mandi

Marketplace where farmers sell fruits and vegetables directly to buyers. We are rebuilding it phase by phase. The old project is on branch `legacy`, for reference only.

## Start of every session

Read `docs/PROGRESS.md`, then `docs/PLAN.md`. Work only on the current phase. Stop at its end and wait for the owner.

## Git

- Work on `dev`. Never commit or push to `main`. Never force push or rewrite history. The owner merges.
- Small commits with clear messages. Push `dev` at the end of each phase.
- Never commit secrets. Real values live only in ignored files (`.env.local`, `.env.render`, `.env.vercel`).

## A task is not done until

- Lint, type check, tests and build pass, and you ran them yourself.
- **A change to the schema, an API flow, an agent flow or the deployment updates `docs/SCHEMA.md` (or `docs/API.md`) and the matching diagram in the same commit.**
- New env variables are in both the local and the production example file.
- `docs/PROGRESS.md` says what is done, mocked, untested and next.
- Choices that matter are in `docs/DECISIONS.md`.

## Diagrams

`docs/diagrams/*.drawio` and the tables in `docs/SCHEMA.md` are generated. Edit `docs/diagrams/schema.spec` or `generate.py`, then run `python3 docs/diagrams/generate.py`. It fails on overlaps. Manual edits to `.drawio` files are overwritten.

## Rules that must hold

- Money is integer paise. Quantities are decimals, never floats.
- Stock changes only through the inventory service, with rows locked as described in SCHEMA.md.
- Order status changes only through the one transition function.
- The user id and role come from the verified login and the database, never from request data or an AI model.
- AI proposes, a person confirms. Agents never block a user and never call payment code.
- Row Level Security is on for every table. The Supabase secret key is used only in the backend.
- Work that must survive a restart is a row in `jobs`, written in the same transaction as the change.
- The web app uses the generated client in `packages/shared`. No handwritten API calls.
- A missing setting stops the build or the start. Never fall back to fake data.
- All screen text is in the translation files. Design for a farmer on a small phone.

## Reports

Never say something works unless you ran it. Say clearly what is mocked or untested. At the end of a phase report what was built, how to test it, what the owner must set up, and what comes next.
