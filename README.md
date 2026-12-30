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

## Financials

The [40 core formulas](FINANCIAL_ENGINE_PHASE_0.md) define the planned
calculation scope. The [TickerNG audit](docs/tickerng-historical-data-audit.md#5-calculation-coverage)
tracks which of their inputs are available from provider data and reviewed filings.

Use `GET /api/v1/stocks/:ticker/financials?year=2025&statement=income&scope=group`
for a fiscal year and statement. Omit both `year` and `period` for the latest
five fiscal years. The default view reads PostgreSQL first and uses one
TickerNG request without a period filter to fill gaps. When the provider has
less history, subsequent reads reuse the available rows for five minutes before
checking again. `data.history` reports the year window and years with stored
observations independently of the page size. A provider failure during backfill
returns available cached rows with `importError`.

`statement` defaults to `all` and `scope` defaults to `group`. Use `nextCursor`
to continue the same filters and fiscal year window from PostgreSQL. Explicit
`year` or `period` requests use the provider's single-period filter on a cache miss.

The importer accepts batches up to 20,000 rows and 16 MiB of decoded JSON.
It normalizes spacing, case, and punctuation and looks up the provider label and
available printed labels exactly in the financial dictionary. A row must fit
the candidate's statement and unit. Conflicting labels or multiple eligible keys
leave it unresolved.
Values are stored in base currency units, currency per share, shares, or decimal
ratios. The database retains the reported label, amount, unit, dictionary version,
and source references. Public responses expose the unit kind and citation
metadata. Identical retries reuse the stored record, and conflicting amounts are
preserved as separate observations.
A TickerNG restatement label is exposed as `providerRestated` and remains
separate from both arithmetic checks and independent verification.

When the request imports data, `data.import` reports accepted, withheld,
ignored, unknown-label, and duplicate rows, plus issue counts. Unknown labels are
included in the ignored count. `PARTIAL` indicates a row issue
such as a rejected unit, conflicting amounts, or missing period dates. An
unsupported metric counts as ignored. A confirmed empty result returns
`FINANCIAL_DATA_NOT_FOUND`. A batch whose relevant rows were all rejected returns
`FINANCIAL_PROVIDER_INVALID_RESPONSE` with issue counts.

Enable `TICKERNG_ALLOW_FINANCIAL_DATA_STORAGE` only when the TickerNG agreement
covers the retention and display of the figures and citation metadata used by
this endpoint. The importer processes the full response in memory and stores
normalized metric records. [TickerNG API reference](https://www.tickerng.com/developers)

### Capture raw historical financials

Run a preview with an authorized `TICKERNG_API_KEY` to inspect what TickerNG
returns for a ticker and scope. The command prints the row count and outcome.
It processes the response in memory and makes no database writes.

```powershell
pnpm exec ts-node scripts/ingest-financial-history.ts GTCO --scope=group
```

The command requests all statements once per scope. The target is FY2020–FY2025.
The response can include other periods and unresolved labels. It retains the
whole response as supplied so comparative columns survive. A complete capture
means the provider's reported total matches the returned rows and the response
has no pagination or partial-response markers. The financials endpoint has no
documented paging contract. A partial response, timeout, rate limit, or invalid
payload is an error. A complete response with zero rows reports `no_data`.
[TickerNG API reference](https://www.tickerng.com/developers)
[TickerNG historical audit](docs/tickerng-historical-data-audit.md#1-retrieval-and-scope)

Use `--store` after applying migrations and confirming that the written
TickerNG agreement for the account permits permanent retention of whole raw
responses, including periods outside the target window, original source row
text, and filing citations. Put the provider agreement or written permission
reference in `TICKERNG_RAW_FINANCIAL_RETENTION_REF`. The public terms do not
establish this permission. [TickerNG terms](https://www.tickerng.com/terms)

Store mode requires an existing NGX company. By default it reuses the most
recent successful capture, including a confirmed empty response. Add `--refresh`
to query TickerNG again. An identical response updates the successful retrieval
timestamps on the existing capture. Changed responses get a new capture and keep
earlier versions available. A failed or incomplete refresh leaves the previous
successful capture available. Each capture contains the exact decoded response
bytes in a separate PostgreSQL table, including the row's original filing URL,
provider page hint, and status. Use the capture ID and original row position to
refer to an observation.

### Review historical financial label mappings

Pass an authorized capture ID from the ingestion command to review its labels.
The optional status filter limits the rows in the report. Totals still cover the
whole capture.

```powershell
pnpm exec ts-node scripts/map-financial-history.ts <capture-id> --status=ambiguous
```

The report records one outcome per raw item. `matched` identifies a canonical
field. `ambiguous` records conflicting or insufficient evidence. `unmatched`
identifies a label without a recognized concept. `out_of_scope` identifies a
recognized concept outside the historical inputs. Rule IDs, dictionary and
mapping versions, and the observed context explain each outcome. Use the capture
ID and zero-based row index to retrieve the exact original value. The report
includes original labels, period strings, units, filing references, and provider
page hints for internal review.

TickerNG's audited responses provide filing and page references. Use explicit
section evidence for parent headings and neighboring rows. Similar labels or
adjacent provider items can still belong to different sections or periods.
The command reads the archive using the existing retention reference and makes
no provider requests or database writes. Keep reports internal.

### Financial data normalization

The TickerNG integration validates the statement batch and its issuer. The
[normalization module](src/modules/financial-normalization/normalize-financial-batch.ts)
maps reported labels to metric codes, converts amounts to base units, and
returns normalized observations with row-level issues. Each observation keeps
its reported amount, unit, reporting scope, dates, and source citation where
available. Unresolved fiscal dates remain unknown until supported by evidence.

Financials reads PostgreSQL first, imports from TickerNG when needed, and
links observations to known document versions before storing them. Repeating
an import reuses matching observations. Older Investo records retain their
provenance in PostgreSQL and stay outside current financial results and coverage.

Refresh a stored issuer using the same importer as the API.

```powershell
pnpm exec ts-node scripts/refresh-financials.ts ZENITHBANK --scope=group
```

### Confirm annual profit from a reviewed statement

Use the operator import after checking that the filing's consolidated income
statement shows total group profit in the selected columns. Record each column's
fiscal dates, amount in thousands of naira, and the physical PDF pages that
support the amount and opening date. Use a source that you have permission to
cite and whose structured financial facts you have permission to retain.

The [GTCO review file](src/modules/financials/reviews/gtco-annual-income-2025.json)
records the FY2024 and FY2025 columns of the 2025 audited annual report. The
operator import checks each amount against its existing TickerNG observation
before saving a separate verified record and filing reference.

Trusted operators can import reviewed files with
`pnpm.cmd financials:review-annual-income <review.json>`.
