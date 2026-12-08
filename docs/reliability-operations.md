# Free-tier reliability operations

## What to watch

Use Cloudflare Workers Observability filtered to `[request]` and `[supabase]`.
Each request has an `X-Request-ID` response header and logs its route, status,
latency, and actual database-call count. Each slow/failed database operation
logs its table/RPC, HTTP method, retry count, duration, and outcome. Do not log
tokens, credentials, request bodies, or customer stock values.

Investigate before adding features when any of these occur:

- readiness failures exceed 1% in a day;
- case detail p95 exceeds 3 seconds;
- 429s repeat, any 5xx rate rises, or there is a database outage for 5 minutes;
- a stock screen exceeds its expected downstream-call budget.

`/api/ready` is the public, safe Worker/database probe. A browser-network
failure is shown as `NETWORK_UNAVAILABLE`; a Worker/database refusal keeps its
server code (`UNAVAILABLE` or `SCHEMA_OUTDATED`). Browser reads do not retry;
the Worker owns one jittered retry for idempotent Supabase reads. Writes are
never automatically replayed.

## Deployment checklist

1. Run new migrations in a Supabase test project and run `npm test` locally.
   For the 8 December stock workflow release, production must run migration 31
   before the Worker is deployed; see [2026-12-08-handoff.md](2026-12-08-handoff.md).
2. Deploy the Worker, then call `/api/ready` and retain the request ID.
3. Open stock cards and one case detail in two branches.
4. Perform one safe, non-production test write in the test project and confirm
   its normal case-state progression.
5. Review Worker/Supabase logs for five minutes for 429/5xx/timeout and call
   counts. Keep the daily GitHub heartbeat and Worker cron enabled.
