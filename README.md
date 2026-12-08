# Stockbuddy backend

A standalone Express and TypeScript API with Prisma, PostgreSQL, email and password
authentication, and JWT access and refresh tokens.

## Run locally

1. Use Node.js 22 and pnpm 10.18.1.
2. Copy `.env.example` to `.env` and set `DATABASE_URL` and `APP_ORIGIN`.
   Auth is off by default. If you enable it, generate two distinct JWT secrets by running
   `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`
   twice.
3. Run `pnpm install`, `pnpm db:migrate`, and `pnpm dev`. The default port is 5050.
   `GET /health` checks the PostgreSQL connection.

## Auth

Set `AUTH_ENABLED=true` to mount the JWT routes. The API can start with auth
disabled and empty JWT secrets.

All auth endpoints are under `/api/v1/auth`.

| Method | Path | Behavior |
| --- | --- | --- |
| POST | /signup | Accepts email and password and starts a session |
| POST | /login | Accepts email and password and starts a session |
| GET | /me | Returns the current user with a bearer access token |
| POST | /refresh | Rotates the refresh cookie and returns a new access token |
| POST | /logout | Revokes the refresh session and clears the cookie |

Signup requires a password of at least 12 characters. Passwords may occupy at
most 72 UTF-8 bytes. Access tokens expire after 15 minutes. Sessions expire
30 days after signup or login. Refreshing preserves the original expiry.
Logout revokes the refresh session. Issued access tokens can remain valid
until expiry while the account is active.

Send browser requests with `credentials: 'include'` and serve the frontend and
API from the same site. The configured frontend origin must match browser POSTs.
Production and staging require HTTPS for the secure refresh cookie. Keep the access token in
memory and share one in-flight refresh request among callers. Reusing a rotated
refresh token revokes that session and requires a fresh login.

## Checks

Run `pnpm prepare:core` after installing dependencies, then run `pnpm lint`,
`pnpm typecheck`, `pnpm test`, and `pnpm build`. To run the integration tests
locally, set `RUN_DB_TESTS=true` and point `DATABASE_URL` at a dedicated,
migrated test database. The test process also needs both JWT secrets and
`APP_ORIGIN`. CI starts its own disposable PostgreSQL instance.

`core/jwt` signs and verifies tokens. `src/modules/auth` owns credentials,
session rules, and auth database queries. The rate limiter
uses per-process memory. Set `TRUST_PROXY_HOPS` to the number of trusted proxy
hops when deploying behind a fixed proxy chain.

## Docker Compose

Configure `.env` with a database reachable from the containers and apply migrations
with `pnpm db:migrate` against that database before starting the stack. Then run
`docker compose up --build`. Open `http://localhost:8080/health` to check the API
through Nginx. Nginx binds to `127.0.0.1:8080` by default and forwards to port
`5050` on the API replicas. Use an HTTPS endpoint in front of Nginx
for browser authentication in production.

## Company Catalogue

Both endpoints are public and use the `/api/v1` prefix.

| Request | Result |
| --- | --- |
| `GET /stocks?query=Fixture%20Aurora` | Ranked companies with `ambiguous` and `nextCursor` |
| `GET /stocks?sector=Fixture%20Telecoms&limit=10` | Stored companies in one sector |
| `GET /stocks/FXAUR` | A single company profile with its stable ID and aliases |

Send `nextCursor` with the same query and sector to continue. The limit defaults
to 20 and is capped at 50. Browse, pagination, and searches shorter than three
normalized characters stay local. Exact ticker, official name, verified alias,
generated alias, and partial matches rank ahead of fuzzy suggestions. Prisma
queries PostgreSQL for a bounded set of spelling candidates. A match before
the fuzzy tier is served directly from PostgreSQL.
If fallback fails and there are local fuzzy suggestions, the response includes
those suggestions and a `lookupError` code.

### TickerNG access

The [TickerNG API docs](https://www.tickerng.com/developers) and
[OpenAPI spec](https://www.tickerng.com/api/v1/openapi) describe
`GET /api/v1/companies` with `q`, `sector`, `limit`, and `offset`, and
`GET /api/v1/companies/{symbol}`. Both use a bearer key. The
[TickerNG terms](https://www.tickerng.com/terms) require downstream attribution
and apply plan-specific quotas.

To use live lookup, set `TICKERNG_API_KEY` in `.env`. After confirming your
TickerNG agreement allows persistent storage and display of issuer metadata, set
`TICKERNG_ALLOW_METADATA_STORAGE=true`. Leave `TICKERNG_FIXTURES=false` and
restart the API. Local hits still come from PostgreSQL. Imported live companies
carry `source: "TICKERNG"` for attribution. Company names, symbols, sectors, and
documented list aliases are used. Ratios and financial statements are discarded.

For a local demo, use a disposable development database. Set
`NODE_ENV=development` and `TICKERNG_FIXTURES=true`, apply migrations with
`pnpm db:migrate`, and run `pnpm dev`. Search for `Fixture Aurora` or look up
`FXAUR`. These issuers are fictional. Imported rows expose
`source: "TICKERNG_FIXTURE"`. Fixture mode is disabled by default and is only
available in development and test environments. Do not enable it against a
database shared with a deployed environment.

Without a configured live or fixture adapter, stored companies are searchable.
A specific lookup that needs external data returns `503 COMPANY_PROVIDER_UNAVAILABLE`.
An exact ticker returns `404` only after the configured adapter confirms that
it has no match.

## Source & Evidence

| Request | Result |
| --- | --- |
| `GET /api/v1/stocks/:ticker/documents?limit=20&offset=0` | Filing metadata for an existing company, with `nextOffset` for the next page |
| `GET /api/v1/documents/:id` | Metadata for one document version, including its original URL |

The list accepts up to 50 records per request and an offset up to 10,000. It
reads PostgreSQL first. A confirmed empty TickerNG response returns an empty list.
Provider failures return an error. A trusted operator can call
`createSourceService(createTickerngFilingsLookup()).refresh(ticker)` to check
for revisions when the local list already has records.

Set `TICKERNG_ALLOW_FILING_METADATA_STORAGE=true` only after confirming that
your agreement permits permanent filing metadata storage, original source links,
and public metadata display. Use the existing `TICKERNG_API_KEY`. The filings
operation uses the bearer-authenticated `GET /api/v1/companies/{symbol}/filings`.
TickerNG documents `kind`, `year`, and `status` filters and plan-specific
request quotas. The filings operation has no documented upstream pagination.
The application paginates stored results. [Developer API](https://www.tickerng.com/developers)
[OpenAPI spec](https://www.tickerng.com/api/v1/openapi)
[Terms of Service](https://www.tickerng.com/terms)

### Process one approved PDF

Call `registerDocument(ticker, metadata, true)` from the internal source
service if you have permission to store and display metadata for a supplied
report. Use its document ID or the ID of a discovered filing with `processPdf`.
For a supplied report, pass the PDF as `pdf: Uint8Array`. For a remote report,
omit `pdf` to download from `https://doclib.ngxgroup.com`. The service rejects
redirects.

Set `permission: { process: true, retainExcerpts: true }` only when both
permissions cover the report. Set `acceptRevision: true` only after confirming
that different bytes are a revision of the selected report. The service adds a
version for the new checksum and preserves the earlier evidence. It reads PDFs
up to 10 MiB and 500 pages and stores up to 12 excerpts with one-based physical
page references. The PDF bytes stay in memory during processing. Image-only
pages require OCR, which this version does not support.

Raw passages are available through the internal repository. Both independent
PDF excerpts and approved verbatim TickerNG excerpts start as `UNVERIFIED`.
Provider excerpts enter through `importTickerngEvidence` and require a matching
document checksum. Missing page references stay null.

Run `pnpm db:migrate` before `pnpm dev`. To verify against a disposable
PostgreSQL instance, set `RUN_DB_TESTS=true`, apply the migrations there, and
run `pnpm test`. The Source & Evidence tests use a synthetic PDF and mocked
network requests.
