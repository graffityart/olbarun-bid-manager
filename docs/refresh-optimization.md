# Lower transfer and faster rank reflection

## Management site

Initial load still fetches the saved settings and rank snapshot. Subsequent visible-page polls use `GET /api/manage?view=status&since=...`: only recent rank records, affected keyword bids, bounded logs and compact job summaries leave the database. Captures, ad lists, request provenance and checkpoint queues are excluded. Unsent local target/limit edits are preserved. A two-minute overlap picks up policy updates written after the rank timestamp. More than 200 changed ranks or a cursor older than 15 minutes requests a full refresh instead of silently losing data. Hidden tabs stop fetching; focusing the page refreshes it immediately. Rank/bid lookups use maps rather than repeated scans of thousands of rows.

## VPS worker (separate rollout)

Cancellation checks and the five-second dispatch loop select only job identity/state; they do not reload keyword IDs or checkpoint arrays. Per-keyword settings validation selects only the current saved row. Heartbeat writes are coalesced within five seconds. Opening-order reads select only needed rank fields for the selected IDs.

When the effective Naver bid differs from saved optimisation memory, the worker checks for unconfirmed attempts before accepting a new baseline. A pending attempt or mismatched pending reduction stays blocked. An accepted baseline clears stale good/failed bid memory, restarts stable checks and starts the existing reflection wait. No bid changes in this step. A fresh post-wait rank is required before the next decision.

During opening passes, at most two due urgent retries may run before the next untouched keyword. Actual price synchronization can request this fast retry. The reflection interval, one-minute observation lifetime, cap, eligibility, selected group and business hours remain enforced. Retry checkpoints distinguish a repeated keyword from an untouched keyword so recovery cannot skip work or replay a confirmed attempt.

## Notebook (separate rollout)

The collector waits one second after successfully delivering a requested rank instead of always adding 15 seconds. An authenticated task response can ask it to recheck a completed active request in two seconds, wait normally while idle or slow polling outside business hours. Search work remains serial; there are no ad clicks, proxy changes or parallel browser bursts.

## Deployment order and verification

Deploy the management/API changes first; they work with the existing notebook and VPS. Notebook/VPS changes require access to the enrolled machines and do not take effect merely because Vercel is deployed. Stop selected jobs gracefully and verify no uncertain attempts before updating/restarting the VPS, then resume the same selection. Update the notebook files and restart its single-instance launcher. Verify a small sample with real timestamps, request identities and existing limits before broad operation. Do not reset pending writes to force progress.

Compare the same authenticated full and incremental responses and the SQL-projected data sizes. Record billing-meter changes over a representative period after deployment; reduced payload sizes alone are not proof of a lower final invoice. No paid plan upgrade or database migration is required.
