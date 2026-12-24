# PostPilot

A private, zero-cost scheduler and comment manager for the owner's own Facebook Pages and Instagram
professional accounts. Claude drafts through a connector; a person approves everything in the dashboard.

- [Setup](docs/SETUP.md)
- [Limits and platform facts](docs/LIMITS.md)

| Phase | State |
|---|---|
| 1. Foundation: database, security rules, login, dashboard shell | Built |
| 2. Scheduling with a mock platform | Next |
| 3. Facebook and Instagram publishing | |
| 4. Comments | |
| 5. MCP server | |
| 6. Deployment | |

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dashboard at http://localhost:5173 |
| `npm test` | All tests, no Docker needed (real-stack tests are skipped) |
| `npm run test:stack` | Security tests against a running local Supabase (`npx supabase start`, needs Docker) |
| `npm run build` | Type-check and build the static site into `dist/` |

## How approval is enforced

Database triggers in `supabase/migrations/*_rules.sql` decide every status change, whichever route it takes.
Only a dashboard sign-in can approve. A token issued to an OAuth client such as Claude carries a `client_id`
and has no direct access to any table. The workers' secret key cannot approve either; the one exception is an
FAQ rule the owner has switched to auto-send, and the database rechecks that rule before sending.
Any edit removes the approval, and approving needs the revision shown on screen.
