# Progress

**Now:** phase 0 is finished and waits for the owner's approval. No app code has been written.

## Done

- 2026-12-26: Uncommitted work from 22 December saved on branch `legacy` and pushed. `dev` created from `main`.
- 2026-12-26: Credential files that `main` did not ignore are now ignored. The Redis dump is no longer tracked.
- 2026-12-26: Old project run and audited. See [AUDIT.md](AUDIT.md).
- 2026-12-26: Plan, schema, API list, decisions, 8 diagrams, env templates and setup guide written. Three reviews of the design were done and their findings fixed.

## Waiting for the owner

- Approve phase 0, including the delete list in AUDIT.md section e.
- Start on [SETUP.md](SETUP.md): old keys first, then steps 1, 4, 5 and 6 for phase 1.
- Decide whether the GitHub repo stays public.

## Not proven yet

| What | Proven in |
|---|---|
| Render reaches Supabase through the session pooler, as `emandi_api` | phase 1 |
| Which signing method local Supabase uses for tokens | phase 1 |
| Licence and coverage of the free pincode data | phase 2 |
| Quality of Hindi speech recognition | phase 8 |

## Known issues

- The old Vercel project builds every branch. Its builds of `dev` will fail after phase 1 removes `Frontend/`. The live site is not affected.
- The old `Backend/` and `Frontend/` folders are still on `dev` until approval.

## Next step

After approval: phase 1, task 1.1 in [PLAN.md](PLAN.md).
