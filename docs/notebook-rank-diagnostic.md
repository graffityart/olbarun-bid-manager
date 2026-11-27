# Windows notebook rank diagnostic

This runner collects read-only Naver search observations and screenshots using the notebook's network. It does not call the advertising API or access the database. No advertising credentials are required.

Use Node.js 24 and the project's pinned Playwright version. Copy the two rank-check scripts and their imported library files into an isolated directory, install Playwright, then install Chromium with `node node_modules/playwright/cli.js install chromium`.

Run from that directory:

```powershell
node scripts/notebook-rank-check.mjs '부산상가철거' 'lastwar.co.kr' PC
```

Use `MOBILE` for a separate mobile observation. Each run writes `result.json` and screenshots into a fresh directory under `OlbarunRankResults` in the user's home directory. An optional fourth argument selects the output directory. Screenshot evidence includes SHA-256 hashes.

The result always marks regional verification false. A notebook located in Busan, its Wi-Fi connection, and a successful screenshot do not independently establish Naver's regional targeting context. Standalone diagnostic results do not authorize automatic bidding; the optional server-requested workflow below uses separate enrollment and provenance checks.

Compare captures with a contemporaneous manual search in the same device category during advertising hours. Under the current Monday–Saturday schedule, ads run 05:00–20:00 Korea time and bidding starts at 05:30. Missing ads outside that window do not establish a rank loss. Collection errors also do not establish absence or justify bid changes.

No ad destination links are clicked. Search navigation and the search page's More control may be used. Screenshots contain public search results; review them before sharing.

Server transfer (preparation)

`scripts/notebook-send-observation.mjs result.json` validates a result locally without sending it. Add `--send` only after configuring the same dedicated `NOTEBOOK_COLLECTOR_SECRET` (at least 32 characters of securely generated random data) on the server and notebook. Never use the application password, database URL, or a Naver key as this secret. It must stay outside the repository and browser UI. The sender accepts only the production HTTPS origin and rejects redirects.

The server endpoint `/api/notebook/observation` authenticates timestamped HMAC requests itself, independently of browser login. With no collector secret configured, transfer is disabled. Request bodies are capped at 32 KiB; observations and signatures expire after 60 seconds. Only exact matches to one live saved keyword/domain row are accepted. Duplicate or older observations cannot replace newer ones.

Accepted data is stored separately under `notebook-rank:DEVICE:ROW_ID`. It does not update settings, bids, ordinary rank records, or job queues. The server discards regional verification claims, image paths and other unrecognized fields. No schema migration is needed. The bid worker remains disabled until its notebook enrollment flags are configured. The management UI does not yet display these separate records.

## Server-requested observations

The enrolled notebook agent polls the authenticated `/api/notebook/task` endpoint and collects only the keyword/device requested by the server. Every task has a random request ID and a three-minute deadline. Results must match the exact request, keyword row, domain and device, and must be newer than the request. The bid worker rechecks that provenance and the 60-second freshness limit immediately before a bid change. An absent, offline, late or inconclusive collector holds the bid. There is no VPS-search fallback.

`NOTEBOOK_RANKS_ENABLED=1` and `NOTEBOOK_LOCATION_CONFIRMED=KR-26` explicitly select the operator-confirmed Busan notebook workflow on the VPS. This uses the owner's physical-location and browser-result confirmation; it is not independent geolocation attestation. `region.verified` remains false. The collector cannot access the advertising API or create bidding jobs. Only existing authenticated management requests create jobs and select keywords and limits.

On the VPS, `node --env-file=.env.worker scripts/notebook-admin.mjs inspect` reports collector and job state without secrets. With all bid jobs stopped, `diagnostic PC` or `diagnostic MOBILE` requests one read-only check of the sample keyword. No bid job is created. A Windows user startup launcher can run the collector after login; the collector's window and network connection must remain active.
