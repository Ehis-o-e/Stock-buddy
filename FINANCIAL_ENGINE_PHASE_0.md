# Stock Buddy Financial Engine

## Phase 0 design and implementation audit

**Decision requested** — approve an annual, database-first Phase 1 that returns traceable historical calculations and explicit gaps. The repository has five historical metric codes. Revenue growth, net margin and, given comparable observations, revenue CAGR and ROA can use those codes. Gross, operating and EBITDA margins need additional financial facts. The proposed total-equity ROE can use assets less liabilities where matched balances support that derivation. This data model cannot yet supply a grounded DCF.

All designs below are proposals. `AGENTS.md` is the repository's agent guide. `documentation.md` documents the AI integration. `CODING_STYLE.md` takes priority and requires an alternative design review, comments and interface declarations before code, and explicit approval before implementation. The seven-file layout is the target. Each file enters the repository when its phase needs it. The requested growth calculations are allocated explicitly in the matrix where the roadmap's short phase descriptions do not name them.

The same issuer, period and calculation contracts apply across the NGX catalogue. Eligibility depends on accounting definitions, available evidence and the business model. MTNN is the walkthrough and the live-data coverage example. Test cases also cover a non-calendar-year industrial issuer, a bank or insurer and an asset-based issuer. New data adapters, models or exception rules require a general accounting or business reason.

### Contents

1. [Existing backend](#1-existing-backend)
2. [Financial data and gaps](#2-financial-data-and-gaps)
3. [Calculation requirements matrix](#3-calculation-requirements-matrix)
4. [Contracts, missing data and verification](#4-contracts-missing-data-and-verification)
5. [Architecture and integration](#5-architecture-and-integration)
6. [File-by-file algorithms](#6-file-by-file-algorithms)
7. [Request lifecycle and API contracts](#7-request-lifecycle-and-api-contracts)
8. [Implementation phases](#8-implementation-phases)
9. [Testing and validation](#9-testing-and-validation)
10. [Decisions and Phase 1 recommendation](#10-decisions-and-phase-1-recommendation)
11. [Phase 1 execution map for approval](#11-phase-1-execution-map-for-approval)

## 1. Existing backend

The inspected working tree uses Express 5, TypeScript, Zod 4, PostgreSQL with Prisma and the `pg` adapter, Vitest and Supertest. Prisma is declared as `^7.1.0` and resolves to 7.10.1 in the lockfile. `src/index.ts` starts and shuts down the server. `src/app.ts` constructs and wires Catalogue, Sources and Financials with injectable provider functions. There is no Analysis module or route. Existing Docker Compose runs API replicas behind Nginx. The repository history has two commits, with the module migrations present in the rebuild commit. [App](src/app.ts) · [Package](package.json) · [Schema](prisma/schema.prisma) · [Compose](compose.yaml)

### Catalogue and issuer resolution

- `createCompanyCatalogue(provider).search(parsedQuery)` ranks stored NGX records by exact ticker, official normalized name, verified alias, generated alias, name substring, alias substring and limited fuzzy matching. Tied top matches can be returned with `ambiguous`. Browse, later pages and short normalized queries stay local. A first-page miss or fuzzy-only result can trigger provider discovery. Local fuzzy suggestions can survive a typed provider failure with `lookupError`.
- `getProfile(ticker)` reads by unique `(exchange, ticker)`. A miss tries exact provider lookup, imports a matched candidate, then fetches the stored row. Sector and issuer upserts and alias insertions occur in a transaction after provider I/O. Reuse preserves the ID. Provider disagreement and provider failure are distinguishable from a confirmed missing symbol. The single-ticker route accepts symbols and the search route accepts names and aliases. [Catalogue service](src/modules/companies/company.service.ts) · [Matching](src/modules/companies/company-matching.ts) · [Catalogue persistence](src/modules/companies/company.repository.ts)

### Financials read, representation and limits

| Audit question | Observed implementation and consequence |
| --- | --- |
| Retrieval | `createFinancialService({ sourceService, lookup }).get(ticker, query)` requires an already-stored issuer. It filters and pages PostgreSQL by year, exact period label, statement and scope. Any first-page rows suppress fallback, even if the requested period is incomplete. A first-page miss calls the provider, validates, normalizes, associates possible sources and persists, then rereads. Later cursor pages are local. Identical misses share work in one process. `refresh(ticker, query)` is an internal explicit import. |
| Multiple years | The schema stores many rows and years per issuer. Unfiltered local reads can return several years and `year` selects one fiscal year. Sorted cursor results contain rows, including versions, rather than one resolved observation per period. There is no guarantee of years covered by an unfiltered import and no coverage inventory or materialization of missing years. |
| Annual and interim | Rows can record FY, H1, Q1–Q4 or `UNKNOWN`, nullable year and start/end dates, provider period label, stock/flow and nullable `cumulative`. `periodBasis` is `YEAR_TO_DATE`, `STANDALONE` for a discrete interval, or `UNKNOWN`. Period type can be inferred from the label, year or label can come from the request, and dates can be absent. These fields cannot always prove comparable durations or a fiscal calendar. Statement scope and discrete/YTD flow basis are independent axes. |
| Scope | API `group` maps to `CONSOLIDATED`, `company` to `STANDALONE`. The importer checks a provided scope against the request and otherwise relies on request context for omitted scope. The current normalization distinguishes omitted scope from explicit `null`, which can default a company request's row to consolidated. The stored model does not record how scope was established. Analysis needs reliable scope evidence before cross-statement or cross-period use. |
| Currency and units | The importer keeps the reported value and unit and creates a base-currency amount using `Prisma.Decimal` and a unit multiplier. It recognizes supported naira notations and scale labels and uses explicit three-letter currencies where supplied. A supplied `naira` total is checked against normalized NGN. No FX conversion occurs. Explicit currency can permit an unrecognized unit at ×1, currency inference is permissive for `N` prefixes, and numeric JSON values can lose precision before conversion. Current arithmetic also inherits Prisma Decimal defaults. Audit these cases before interpreting affected rows. |
| Source linkage | When an incoming line contains a URL, Financials checks the first 50 results of `sourceService.list(ticker, { limit: 50, offset: 0 })`. An exact, unique URL match links a `SourceDocument` ID, otherwise the link stays null. Source discovery failures with `SOURCE_PROVIDER_*` permit import without a link. The URL, page and row can exist independently of the document link. A match by URL is not checksum verification. Financial metrics have no passage foreign key. |
| Restatements | The ingestion hash deduplicates retries. Changed values can create a row with `restatesId`; existing metric rows remain available. The predecessor lookup groups by metric, period labels/dates and statement type/scope, omitting currency, cumulative basis and filing lineage. Descending predecessor rows are put directly into a `Map`, so a duplicate identity can select an older predecessor. A change in values can reflect extraction corrections or conflicting filings, and the link alone cannot certify an issuer restatement. There is no canonical or point-in-time selection. Normally `get` will not refresh an already populated query. |
| Missing and unverified | The schema requires a value for each stored metric. A missing fact is a missing row. Unsupported lines are ignored. Malformed or conflicting supported lines can reject a response. An import with no supported drafts throws `FINANCIAL_DATA_NOT_FOUND`, which does not establish that an issuer never disclosed the line. Provider imports set `UNVERIFIED`. Provider checks and copied consistency flags are separate from independent verification. Source links, source page, dates and metadata can be null. |
| Adequacy | Existing storage is sufficient for some early calculations when rows and comparable periods exist. It lacks the concepts, timing and attribution needed for broad profitability, leverage, per-share, forecast and valuation results. Schema support for a field is distinct from actual issuer-level population. |

Code references at the owning interfaces. [Financials service](src/modules/financials/financial.service.ts) · [Financials validation](src/modules/financials/financial.schema.ts) · [Financials persistence](src/modules/financials/financial.repository.ts) · [Financial metrics migration](prisma/migrations/20261207010000_financial_metrics/migration.sql) · [Index rename migration](prisma/migrations/20261207220132_financial_metrics/migration.sql)

### Source & Evidence

- The filing list requires a stored issuer, reads PostgreSQL first and discovers on an empty first page, with a short cache for confirmed empty responses. `get(id)` reads one document version. Source metadata includes publisher URL, type, provider/external ID, period, revision, checksum and timestamps where available. `reportingPeriod` from TickerNG filing discovery is a year string when provided, so it cannot establish exact financial period boundaries by itself.
- Metadata/version hashes and checksum siblings preserve earlier versions. `processPdf({ id, permission, pdf?, acceptRevision? })` is an internal, permission-gated byte or official NGX URL flow. It extracts a bounded number of relevant text excerpts with one-based physical PDF page positions, without OCR or automatic financial fact extraction. `importTickerngEvidence(id, checksum, evidence, authorized)` separately imports permitted provider excerpts matched to a checksummed TickerNG version. Excerpts start unverified. Public routes return metadata only. [Source service](src/modules/sources/source.service.ts) · [Source persistence](src/modules/sources/source.repository.ts) · [Source routes](src/modules/sources/source.routes.ts)

### TickerNG and permissions

The adapter implements bearer-authenticated company search/profile, filing discovery and financial statements. Financials uses `/companies/{symbol}/financials` with `statement`, `scope`, optional `period` and `includeUnverified=true`, a 15-second deadline and no redirect. The parser accepts a single line, a line array or an item envelope. The company fixture switch is limited to development/test and provides fictional profiles. The Financials and Sources suites inject mocks separately. The transport distinguishes timeouts, throttling, invalid bodies and service failures. Except for exact company lookup, the transport treats non-429 HTTP failures, including upstream 404, as unavailable. [TickerNG client](src/integrations/tickerng/tickerng.client.ts) · [TickerNG transport](src/integrations/tickerng/tickerng.live.ts)

The local configuration contains a key setting and all three storage flags are enabled. That confirms configuration only. Public TickerNG documentation corroborates the statement query and describes upstream company share counts, ratios, screener sorting and macro series. The app does not retain those market and macro fields or call the screener/macro interfaces. Public terms require attribution, preservation of failed or unverified flags and compliance with plan limits. Exact account quotas, retention and public derived display rights, quote history and benchmark coverage require agreement or upstream payload verification. The OpenAPI download was inaccessible in the browser check. No authenticated provider request was made. TickerNG is the only external financial-data provider proposed here. [TickerNG developer reference](https://www.tickerng.com/developers) · [TickerNG terms](https://www.tickerng.com/terms)

### Existing HTTP and checks

| Existing public path | Current success data |
| --- | --- |
| `GET /api/v1/stocks` | `{ companies, ambiguous, nextCursor, lookupError? }` |
| `GET /api/v1/stocks/:ticker` | Stored issuer profile with sector and aliases |
| `GET /api/v1/stocks/:ticker/documents` | `{ documents, nextOffset }` |
| `GET /api/v1/documents/:id` | One version's metadata |
| `GET /api/v1/stocks/:ticker/financials` | `{ metrics, nextCursor }` with decimal strings and nullable references |

Zod middleware validates request pieces into `validatedParams`, `validatedQuery` or `validatedBody`. Public routes are rate limited. Success uses `{ success: true, data, message }` and errors use `{ success: false, error: { code, message, details? } }`. Errors map validation to 400, access to 401/403, absence to 404, conflicts to 409, rate limiting locally to 429 and provider invalid/unavailable-or-throttled/timeout to 502/503/504. Express accepts JSON bodies up to 16 KB and emits `X-Request-Id`. [Validation](src/shared/middleware/validation.middleware.ts) · [Response helpers](src/shared/utils/response.utils.ts) · [Status mapping](core/errors/src/constants.ts)

Existing tests cover unit scaling, negative values and precision examples, unsupported EPS, mocked TickerNG requests, and a non-DB source timeout. Database-gated Supertest suites exercise catalogue local hits and fallback, source metadata and PDF version preservation, and Financials read-through, pagination, source association and one restatement for a fictional issuer. Tests do not establish real MTNN record coverage, period comparability, canonical restatement selection or live TickerNG entitlement. [Financial normalization tests](tests/unit/financial/financial-normalization.test.ts) · [Financial API tests](tests/integration/api/financials.test.ts) · [Source API tests](tests/integration/api/source-evidence.test.ts) · [Catalogue tests](tests/integration/api/company-catalogue.test.ts)

## 2. Financial data and gaps

| Stored code | Accounting concept | Period and potential use |
| --- | --- | --- |
| `REVENUE` | Revenue or turnover recognized by the mapping | Income flow. Growth, CAGR, margins and forecast seed when comparable. |
| `NET_INCOME` | Net income, profit after tax or profit/loss for period/year aliases. Owner attribution and continuing operations are unqualified by the schema. | Income flow. Like-for-like net margin, growth and total-basis return ratios only when the accounting definition is known. Cannot substitute for ordinary parent earnings or a diluted EPS numerator. |
| `TOTAL_ASSETS` | Total assets | Balance-sheet stock. Average assets or total equity bridge with matched liabilities. |
| `TOTAL_LIABILITIES` | Total liabilities | Balance-sheet stock. With assets can derive reported total equity on the same version, date, scope and currency. Cannot stand in for financial debt. |
| `OPERATING_CASH_FLOW` | Net cash from operating activities | Cash flow, including the filing's classifications. Needed for cash conversion and simplified FCF. No reported CapEx in the current model. |

| Missing group | Specific financial inputs or metadata to source before enabling dependent results |
| --- | --- |
| Profitability and returns | Gross profit or cost of sales, comparable operating profit/EBIT, compatible D&A, EBITDA definition and reconciliation, explicit earnings attribution, total/parent/common equity and non-controlling or preferred interests as relevant. |
| Cash flow and liabilities | Cash purchases of PP&E and intangibles, tradable debt and other financing borrowings split by maturity, lease liabilities, cash equivalents and restricted/operating cash, finance costs and debt/lease interest, current assets/liabilities, quick asset components. |
| Shares and periods | Ordinary earnings, reported basic/diluted EPS, weighted-average basic/diluted shares, period-end ordinary outstanding shares, dated equity and corporate-action events, class and treasury-share policy, original currency/share unit, version lineage, original statement and comparable fiscal windows. |
| Modeling and bridge | Operating NWC classification, normalized cash taxes, forecast policy for interest deductibility and losses, terminal reinvestment, fair-value or explicitly labeled book proxies for claims, NCI, preferred equity, nonoperating assets and like-for-like as-of dilution. |
| Market and economic | Dated per-share price and equity value, suitable risk-free curve or approved proxy, beta and benchmark methodology, equity risk premium and any incremental country premium, marginal debt yield/spread, declared distributions, FX only for future explicit conversion. An input may be supplied as a disclosed assumption where the formula permits. A public endpoint or an advertised screener field does not establish suitable dated data. |

More metric codes and a share/per-share unit representation would be needed to persist the additional historical facts. The current financial model accepts monetary rows with a required currency and no first-class share unit. Fiscal-period proof, issuer/accounting classification, revision lineage and traceable verification need stronger read metadata. Prices and dated assumptions can enter through a future typed read or request inputs. Phase 0 proposes no migrations, forecast tables or calculation persistence.

### Configured PostgreSQL snapshot

A read-only transaction confirmed that all five checked-in migrations are marked applied. The configured database contained financial rows for one issuer, MTNN. It held 55 rows across the five codes, all consolidated NGN and tagged fiscal 2025. There were 15 revenue, 15 net income, 7 assets, 8 liabilities and 10 operating cash flow rows. Ten rows are flagged `FY` and 45 `UNKNOWN`. Every row lacks start/end dates, every row is independently unverified, and none has `restatesId`. Provider checks were `OK` on 52 rows and `UNVERIFIED` on three. All rows have a document link. MTNN had 32 documents and zero retained evidence passages at the time of inspection. This is an inventory of stored metadata. It establishes neither 55 distinct observations nor the reporting period of every cited statement. There is no stored prior fiscal year for baseline comparisons. No financial values or credentials were retrieved for this audit.

## 3. Calculation requirements matrix

Each row gives the identifier, formula, financial interpretation, accounting suitability, required and optional operands, coverage/derivation, external inputs, period/scope, rules, result type and phase. The profiles below specify the shared units, evidence and missing behavior used in each row. `Stored` means the code exists. Actual comparability and eligibility are evaluated for each requested period. `Gap` lists required facts beyond the five codes. `Derive` is a permissible deterministic route once its prerequisites are supported. `External` means dated market/economic information may be required. User assumptions can satisfy only the designated assumption inputs. `—` means no additional input of that kind.

### Units, periods, scope and evidence profiles

| Profile | Timing and scope | Evidence and applicability |
| --- | --- | --- |
| **Flow** | Same issuer, fiscal interval, statement scope and currency. Use a confirmed full FY or equal discrete/YTD window as appropriate. Normalize amount to base currency. | Selected Financials row IDs, source version and page where provided. Use the same accounting definition/accounting framework and compatible filing versions across lines. |
| **Compare** | Matching fiscal windows in consecutive fiscal years for YoY, or identified comparable fiscal endpoints and elapsed fiscal intervals for CAGR. Use consistent scope and currency per Flow. | Both observations, original periods and any approved recast or split adjustment. Missing comparability metadata returns `UNAVAILABLE`. Known incompatible inputs explicitly bound to a formula return `INVALID`. Unadjusted incompatible candidates are excluded. |
| **Stock** | Same as-of date, entity scope, currency and compatible statement lineage. Balance-sheet figures are snapshots. | Fact and version for each balance. One compatible statement version is required for deriving total equity from assets and liabilities. |
| **Average** | Full matched flow plus opening and closing stocks for its exact boundaries. Opening can be the preceding close when the fiscal and restatement basis agrees. | Flow evidence and both stock observations. Record restated opening balance when applicable. No end-only fallback or automatic annualization of interim returns. |
| **Shares** | Historical EPS uses the period's weighted-average denominator. Period-end values use outstanding ordinary shares at the specified date. Quote, earnings and share data must refer to the same issuer, class and split basis. | Filing EPS and capital-note facts, any corporate-action evidence, and the purpose and timing of each share count. Share counts use actual shares. EPS uses base currency per share. |
| **Forecast** | Annual steps 1 through N from one dated full fiscal-year anchor. Currency, nominal convention, entity scope and operating/lease treatment remain consistent throughout. | Historical anchor lineage plus dated, versioned effective assumptions and upstream calculation IDs. Label every projected output. Generic FCFF initially applies to suitable nonfinancial operating businesses. |
| **Market** | Dated quote, benchmark and security class. Use trailing FY or verified TTM policy identified in the row. All quote and statement currencies and units must align. | Approved TickerNG market observations with timestamps, or explicitly declared inputs where supported, plus Financials IDs. Never treat provider multiples as underlying operands. |
| **Valuation** | Common valuation date, fiscal anchor, currency, nominal rate basis and consolidated/standalone scope. DCF uses a single fiscal-year-end date and annually spaced year-end cash flows in Phase 5. | Full constituent results, sources, assumption values and provenance, date alignment and a nonoverlapping bridge to the correct share class. Each model has an applicability gate. |

`M` means money in base currency, `S` actual shares, `M/S` money per ordinary share, `r` decimal fraction (`0.10` means 10%), and `×` dimensionless multiple. All finance amounts, weights and rates use decimal strings at the API. Number is reserved for bounded counts and years. `Avg(X) = (X_open + X_close) / 2`. For every row, a missing required operand yields `UNAVAILABLE` with exact operand and period unless an already established input violation makes that calculation `INVALID`. A valid optional operand can refine a formula only under the stated convention. Every successful result links to all used operands even when a derivation has several leaves. Symbols describe accounting concepts as further qualified in each row.

### A. Historical growth

| Name and ID | Exact formula and meaning | Inputs, coverage and derivation | Restrictions and suitability | Profile, result, phase |
| --- | --- | --- | --- | --- |
| Revenue growth `revenue_growth` | `R_t / R_(t−1) − 1`. Relative top-line change. | Required revenue at both endpoints **stored**. Optional compatible restated comparatives. External —. | Prior revenue > 0, current ≥ 0. Compare equivalent revenue definitions and duration. A changed segment perimeter or accounting basis requires a recast or a comparability gap. | Compare, `r`, 1 |
| Net income growth `net_income_growth` | `NI_t / NI_(t−1) − 1`. Relative earnings change. | Required NI at both endpoints **stored**. Optional disclosed like-for-like recast. External —. | Prior > 0 and current ≥ 0. Flag loss-to-profit, profit-to-loss, both losses and zero bases. Return qualitative transition and optional same-basis absolute change, with the percentage `INVALID`. Use the same total or attributable/continuing definition on both sides. | Compare, `r`, 1 |
| EPS growth `eps_growth` | `EPS_t / EPS_(t−1) − 1`. Change in earnings per ordinary share. | Required matching reported or computed EPS variant, **gap**. Derive as E. Optional split-adjusted recast. External — unless later corporate-action input requires it. | Same positive-base policy as net income. Match basic/diluted, reported/calculated, class, restatement and split basis. | Compare + Shares, `r`, 3 |
| Compound annual growth `cagr` | `(X_end / X_start)^(1/n) − 1`. Constant annual rate linking two endpoints. | Required series, FY endpoints, elapsed fiscal years `n`. Revenue **stored**, NI **stored**, EPS **gap**. Optional comparable intervening values for display. External —. | `n` positive integer across proven complete fiscal years, positive endpoints. Calendar/fiscal year labels alone do not prove duration after a year-end change. Disclose gaps in intervening observations. Earnings CAGR must disclose that endpoint math can conceal interim losses. | Compare, `r`, revenue and NI in 1, EPS variant in 3 |

### B. Profitability

| Name and ID | Exact formula and meaning | Inputs, coverage and derivation | Restrictions and suitability | Profile, result, phase |
| --- | --- | --- | --- | --- |
| Gross profit margin `gross_margin` | `GP / R`. Revenue left after documented cost of sales. | Revenue **stored**. Gross profit **gap**. Derive `GP = R − COGS` if complete and definition-aligned. Optional direct total for reconciliation. External —. | `R > 0`. Use matching gross/net presentation. An issuer with no applicable cost-of-sales presentation has an applicability gap. | Flow, `r`, 1 |
| Operating profit margin `operating_margin` | `OP / R`. Operating profitability before financing and income taxes under the selected definition. | Revenue **stored**. Operating profit **gap**. Derive from a complete, nonoverlapping income-statement reconciliation when the applicable operating definition is known. Optional reconciliation when presentation changes. External —. | `R > 0`. Match reporting policy over time. Do not equate all reported operating-profit subtotals with a generic EBIT definition across issuers and reporting regimes. | Flow, `r`, 1 |
| EBITDA margin `ebitda_margin` | `EBITDA / R`. Operating earnings before D&A under a disclosed definition. | Revenue **stored**. EBITDA **gap**. Derive `matched operating EBIT + included D&A`, or accept comparable reported EBITDA with reconciliation. Optional adjustment details. External —. | `R > 0`. D&A must be embedded in the chosen earnings and added back once. Keep adjusted EBITDA and lease treatments explicit. Usually unsuitable for comparing lenders. | Flow, `r`, 1 |
| Net profit margin `net_margin` | `NI / R`. Profit after tax per unit of revenue. | Revenue and NI **stored**. Optional comparable total/continuing classification evidence. External —. | `R > 0`. Negative margin valid. Prefer whole-entity total NI against whole-entity revenue and label the earnings basis. Banks and insurers need consistent revenue definitions within their accounting models. | Flow, `r`, 1 |
| Return on assets `roa` | `NI_total / Avg(total assets)`. After-tax return on the average asset base. | Total-basis NI and both asset balances **stored concepts**. Optional restated opening assets. External —. | Both assets > 0. Match total earnings and total assets. This is a net-income ROA convention. Warn on material acquisitions or changing balance sheets. | Average, `r`, 1 |
| Return on equity `roe` | `NI_total / Avg(E_total)` or `NI_common / Avg(E_common)` as separate labeled variants. | NI, assets, liabilities **stored concepts**. Direct equity and common earnings/equity **gaps**. Derive total equity per Stock. Optional matched direct equity for reconciliation. External —. | Both selected equity balances > 0. Total variant includes NCI consistently. Common variant uses common earnings/equity after preferred and NCI attribution. Loss with positive equity may yield a negative return. | Average, `r`, total in 1, common after attributable data in 3 |

Accounting presentations can change across reporting regimes. Require a common operating-profit definition before trend use and record changes such as IFRS 18 adoption. [IFRS 18 Presentation and Disclosure in Financial Statements](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-18-presentation-and-disclosure-in-financial-statements/)

### C. Cash flow

| Name and ID | Exact formula and meaning | Inputs, coverage and derivation | Restrictions and suitability | Profile, result, phase |
| --- | --- | --- | --- | --- |
| Operating cash flow `operating_cash_flow` | `OCF = reported net operating cash flow` after currency-unit normalization. Provides the reported cash generation baseline. | OCF **stored**. Optional cash flow classification notes. External —. | Negative valid. Explicitly label interest and tax classifications where relevant. Combined or YTD flows must prove their windows. | Flow, `M`, 2 |
| Cash flow to net income `ocf_to_net_income` | `OCF / NI_total`. Cash conversion relative to earnings. | OCF and NI **stored concepts**. Optional working-capital and financing presentation notes. External —. | NI > 0. Negative OCF remains informative. Classifications and noncash items can dominate. Generic operating-company interpretation for nonfinancials. | Flow, `×`, 2 |
| Cash capital expenditure `cash_capex` | `cash purchases of PP&E + cash purchases of eligible intangibles`, stated as positive outflows. | **Gap**. Approved sum of identified cash purchases or matching reported cash total. Optional PP&E/intangibles breakdown. External —. | Confirm full coverage and sign conventions. Exclude disposal receipts, lease inception and noncash capitalizations. Spectrum/licences require disclosed recurring versus exceptional treatment. | Flow, `M`, 2 |
| Simplified free cash flow `simplified_fcf` | `OCF − cash_capex`. Cash after specified investment, under reported OCF classifications. | OCF **stored**, cash CapEx **gap** or derived above. Optional classification detail. External —. | Negative valid. Purchase outflows use positive convention. This is a reported cash flow cross-check. It does not automatically remove financing effects, normalize cash tax or include all reinvestment. | Flow, `M`, 2 |
| Free cash flow margin `fcf_margin` | `simplified_fcf / R`. Cash remaining after the defined spend per unit of revenue. | Revenue and OCF **stored**, CapEx **gap**. Optional separate capex categories. External —. | `R > 0`; compare only consistent OCF and CapEx definitions. Negative valid. | Flow, `r`, 2 |
| CapEx to revenue `capex_to_revenue` | `cash_capex / R`. Cash reinvestment intensity. | Revenue **stored**, CapEx **gap**. Optional breakdown and timing commentary. External —. | `R > 0`, spend ≥ 0 after normalization. Noncash lease additions remain outside this ratio. | Flow, `r`, 2 |

Preserve the issuer's cash classifications and treat the simplified FCF definition as an analytical convention. FCFF has different operating tax and financing rules. [IAS 7 Statement of Cash Flows](https://www.ifrs.org/issued-standards/list-of-standards/ias-7-statement-of-cash-flows/)

### D. Debt and financial health

| Name and ID | Exact formula and meaning | Inputs, coverage and derivation | Restrictions and suitability | Profile, result, phase |
| --- | --- | --- | --- | --- |
| Total borrowings `total_borrowings` | `B = B_current + B_noncurrent`, excluding leases and any claim separately assigned to the bridge. | **Gap**. Derive from complete nonoverlapping financing rows or use a reconciled direct total. Optional reconciliation to total liabilities. External —. | Components ≥ 0. No total-liability proxy. Debt and operating-payable classification require issuer evidence. Lender deposits are operating funding for a bank model. | Stock, `M`, 2 |
| Total lease liabilities `total_lease_liabilities` | `L = L_current + L_noncurrent`. Recognized lease liabilities. | **Gap**. Derive if both maturity buckets supplied, or use a reconciled direct carrying amount. Optional lease-note reconciliation. External —. | Nonnegative obligations. Include a reported zero only with affirmative scope coverage. Exclude leases already reclassified to a counted instrument. | Stock, `M`, 2 |
| Net borrowings `net_borrowings` | `B − C_available`. Borrowings net of available cash and cash equivalents. | Borrowings and available cash **gaps**. Derive available cash from compatible cash and restrictions where complete. Optional cash reconciliation. External —. | Debt and cash ≥ 0. Negative result means net cash. Document scope of restricted/operating cash. This historical indicator can use a different cash definition from the DCF bridge. | Stock, `M`, 2 |
| Lease-adjusted net debt `lease_adjusted_net_debt` | `B + L − C_available`. Adds recognized lease financing to net borrowings. | Borrowings, leases and available cash **gaps**. Derive from the three validated components. Optional direct total comparison. External —. | Count leases once. Disallow mixed currency or maturity overlaps. Banks/insurers require industry-specific treatment. | Stock, `M`, 2 |
| Debt to equity `debt_to_equity` | `(B + L) / E_total`. Book leverage including leases. | Debt and leases **gaps**. Total equity **derivable** from aligned assets/liabilities or direct equity later. Optional separate ex-lease display under a different ID/version. External —. | Equity > 0. Negative equity invalidates this interpretation. Match group debt with group equity. Generic lender comparison is unsuitable. | Stock, `×`, 2 |
| Finance-cost coverage `finance_cost_coverage` | `defined operating EBIT / gross finance costs`. Coverage of the reported financing-cost basket. | EBIT and finance costs **gaps**. Optional gross-to-net breakdown. External —. | Gross basket > 0, consistent scope and period. Net finance income/cost is not a substitute. Negative EBIT yields signed shortfall coverage with a warning. FX/lease effects can make this differ from interest coverage. | Flow, `×`, 2 |
| Strict interest coverage `interest_coverage` | `defined operating EBIT / (borrowing interest + applicable lease interest)`. | Interest split and EBIT **gaps**. Exact defined interest aggregate acceptable. Optional reconciliation to finance costs. External —. | Denominator > 0. Include lease interest only under debt treatment and align EBIT with that policy. Exclude FX, unrelated finance charges and capitalized amounts outside the documented expense definition. | Flow, `×`, 2 |
| Current ratio `current_ratio` | `current assets / current liabilities`. Balance-sheet liquidity by current classification. | Both **gaps**. Direct totals or complete classifications only. Optional classified reconciliations. External —. | Current liabilities > 0, assets ≥ 0. Financial institutions with liquidity-based presentation need sector-specific measures. | Stock, `×`, 2 |
| Quick ratio `quick_ratio` | `(unrestricted cash equivalents + short-term liquid investments + collectible current receivables) / current liabilities`. | All **gaps**. Derive numerator from proven nonoverlap or from current assets less all nonquick items if exhaustive. Optional components/reconciliation. External —. | Current liabilities > 0. Exclude inventory, prepayments, restricted cash and illiquid items. Use a common liquidity definition across periods. | Stock, `×`, 2 |

Recognized lease liabilities and right-of-use assets affect debt and operating presentation. Carry a lease policy through historical ratios and DCF. [IFRS 16 Leases](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-16-leases/)

### E. Per-share analysis

| Name and ID | Exact formula and meaning | Inputs, coverage and derivation | Restrictions and suitability | Profile, result, phase |
| --- | --- | --- | --- | --- |
| Reported EPS `reported_eps` | `EPS_base = EPS_as_reported × currency_unit_scale`, with one result per basic or diluted variant. | Reported EPS and unit **gaps**. Optional separately computed comparator. External —. | Convert minor-currency units, e.g. kobo ÷ 100 for naira. Record continuing or total earnings and share class. Negative and zero EPS valid. | Flow + Shares, `M/S`, 3 |
| Basic EPS `basic_eps` | `ordinary earnings attributable to parent shareholders / weighted-average basic shares`. | Ordinary earnings and shares **gaps**. Derive numerator only from documented attribution and preferred adjustments. Derive weighted average from time-weighted, split-adjusted ordinary outstanding shares if complete. Optional disclosed EPS cross-check. External —. | Shares > 0. Exclude treasury shares. Correct historical share bases for applicable splits/bonus issues. | Flow + Shares, `M/S`, 3 |
| Diluted EPS `diluted_eps` | `(ordinary earnings + eligible after-tax numerator adjustments) / (weighted-average basic shares + eligible weighted incremental shares)`. | **Gap**. Use filed adjusted components or derive with a complete IAS 33 instrument schedule, issue terms and relevant prices. Optional reported diluted EPS cross-check. External market observations only if deriving instrument dilution needs them. | Include only dilutive instruments under applicable EPS rules. Required data provision is distinct from zero dilution. Loss periods can exclude anti-dilutive instruments. EPS dilution has its own period and differs from valuation-date dilution. | Flow + Shares, `M/S`, 3 |
| Book value per share `book_value_per_share` | `common equity / ordinary shares outstanding at close`. | Common equity and period-end shares **gaps**. Derive common equity from known owner/preferred components. Optional corroborating reported BVPS. External —. | Shares > 0. Signed negative BVPS valid with warning. Keep share class and NCI attribution consistent. | Stock + Shares, `M/S`, 3 |
| Share count changes `share_count_change` | `S_close,t − S_close,t−1`; percentage `S_close,t / S_close,t−1 − 1`. | Dated constant-basis ordinary shares **gap**. Optional event bridge. Derive using issuer events if complete. External —. | Both counts > 0. Align split/bonus-issue basis. Flag share issuance, conversions or repurchases separately where documented. | Compare + Shares, `S` and `r`, 3 |
| Dilution percentage `dilution_pct` | `(S_diluted − S_basic) / S_basic` for matching EPS weighted averages. Measures incremental denominator dilution. | Both share denominators **gaps**. Derive under diluted EPS rules. Optional instrument-level breakdown. External — when reported denominators suffice. | Basic > 0, diluted ≥ basic. Publish phrasing about denominator dilution. It is not ownership-loss percentage or dilution inferred from year-over-year share count. | Flow + Shares, `r`, 3 |

IAS 33 governs period-specific numerator, weighted average, potentially dilutive instruments and anti-dilution. Each reported or calculated EPS variant carries its own lineage. [IAS 33 Earnings per Share](https://www.ifrs.org/issued-standards/list-of-standards/ias-33-earnings-per-share.html/)

### F. Financial forecasting

| Name and ID | Exact formula and meaning | Inputs, coverage and derivation | Restrictions and suitability | Profile, result, phase |
| --- | --- | --- | --- | --- |
| Revenue forecast `forecast_revenue` | `R_t = R_(t−1) × (1 + g_t)`. Grows the prior year's sales. | Initial revenue **stored concept**, annual `g_t` assumed. Optional documented historical calibration. No external feed required with explicit assumptions. | FY base and all projected revenues > 0; `g_t > −1`. Segment-specific modeling later. | Forecast, `M` for each year, 4 |
| Operating margin forecast `forecast_operating_margin` | `m_t = explicitly supplied operating EBIT margin for year t`. If using an evidenced constant historical scenario, the caller supplies the labeled historical ratio as its assumed margin. | `m_t` assumed. Optional Phase 1 calibration `operating profit / R` if definition matches. No automatic historical carry-forward. | Signed margins allowed. Greater than 100% requires an alternative operating definition outside v1. Operating income must belong to the same enterprise and treatment. | Forecast, `r`, 4 |
| EBIT forecast `forecast_ebit` | `EBIT_t = R_t × m_t`. Earnings from forecast operations on the chosen definition. | Revenue forecast and margin. Optional reconciliation to reported operating terminology at the base. No external input. | EBIT can be negative. Exclude interest, nonoperating income and exceptional items where normalization policy calls for it. | Forecast, `M`, 4 |
| Operating taxes and NOPAT `forecast_operating_tax`, `forecast_nopat` | `Tax_t = max(EBIT_t, 0) × tau_t`; `NOPAT_t = EBIT_t − Tax_t`. | EBIT, explicit operating tax `tau_t`. Optional dated tax reference. User cases can supply rates, so a market feed is unnecessary. Historical cash-tax model **gap**. | `0 ≤ tau_t ≤ 1`. V1 elects no automatic tax benefit on loss or use of tax loss carryforwards. Operating taxes exclude financing shields. Use distinct assumptions for WACC tax shields where appropriate. | Forecast, `M` per result, 4 |
| D&A forecast `forecast_da` | `DA_t = R_t × d_t`. Adds back depreciation and amortisation embedded in EBIT. | Revenue forecast and explicit `d_t`. Historical D&A calibration **gap**. Optional split between owned assets, intangibles and ROU depreciation. External —. | `d_t ≥ 0`. Match precisely the D&A included in EBIT, including ROU treatment where applicable. High ratios receive an assumption warning where policy defines a material threshold. | Forecast, `M`, 4 |
| Economic CapEx forecast `forecast_capex` | `CapEx_t = R_t × c_t`. Models operating investment under the forecast lease policy. | Revenue forecast and `c_t`. Historical cash CapEx and lease additions calibration **gaps**. Optional capex component schedule as evidence. External —. | `c_t ≥ 0`. With leases treated as financing, include economic ROU additions/renewals as investment and exclude lease debt proceeds/principal from FCFF. Do not count lease cash rent again. | Forecast, `M`, 4 |
| Net working capital forecast `forecast_nwc` | `NWC_t = R_t × w_t`. Base `NWC_0 = operating current assets − operating current liabilities` under matching definitions. | Revenue forecast, explicit `w_t`. Opening operating balances **gaps** for first-year change. Optional sourced opening components. External —. | Signed NWC permitted for operating models with supplier funding. Exclude cash, financing debt/lease liabilities and items addressed in taxes or the bridge. A user forecast ratio cannot supply missing historical opening NWC. | Forecast, `M`, 4 |
| Change in net working capital `forecast_delta_nwc` | `ΔNWC_t = NWC_t − NWC_(t−1)`. Increase is a cash use. | Forecast NWC and previous forecast NWC or historical opening NWC **gap** for year 1. Optional seasonality/definition commentary. External —. | Preserve sign. Align closing previous balance and current model; a later year can succeed when both its modeled balances exist even if opening actual NWC was missing. | Forecast, `M`, 4 |
| Free cash flow to firm `forecast_fcff` | `FCFF_t = NOPAT_t + DA_t − CapEx_t − ΔNWC_t`. Operating cash to all providers of capital. | Required forecast results. Revenue anchor **stored concept**, other operands are assumptions or derived except historical opening NWC **gap**. External —. | Signed FCFF valid for explicit years. Financing costs, distributions and debt proceeds are excluded. No generic lender/insurer FCFF. | Forecast, `M`, 4 |

### G. Cost of capital

| Name and ID | Exact formula and meaning | Inputs, coverage and derivation | Restrictions and suitability | Profile, result, phase |
| --- | --- | --- | --- | --- |
| CAPM cost of equity `cost_of_equity_capm` | `Ke = Rf + beta × ERP + CRP_incremental`. Required return for common equity. Base CAPM has no incremental premium when the stated convention already includes relevant country risk or explicitly elects absence. | Dated or explicitly assumed `Rf`, beta and ERP. Optional incremental CRP with rationale. **No stored operands**. External inputs required for a market-calibrated case. Later beta derivation requires matching stock and benchmark returns, sample window and leverage method. | Nominal currency/maturity alignment, no double country-risk premium, finite beta and nonnegative premiums under v1. Result `Ke > 0`. Do not label a local nominal rate risk-free without documenting credit/FX treatment. | Market + Valuation, `r`, 5 |
| Pre-tax cost of debt `cost_of_debt` | `Kd = dated marginal borrowing yield`, or `Kd = Rf_debt + spread`. Proxy variant `interest_expense / Avg(matched interest-bearing debt)` for a compatible year, explicitly labeled historical borrowing cost. | Yield or benchmark and spread; proxy needs strict interest and matched debt **gaps**. Optional identified instrument, credit/lease treatment. External for dated yield or benchmark. Explicit assumption or proxy allowed with provenance. | `Kd ≥ 0` in v1. Historical proxy requires positive opening and closing debt and no mismatch of interest composition, currency or durations. Zero debt with explicit zero target debt weight omits this operand in WACC. | Market + Valuation, `r`, 5 |
| Weighted average cost of capital `wacc` | `V = E_mv + D_mv + P_mv`; `WACC = (E_mv/V)Ke + (D_mv/V)Kd(1−Ts) + (P_mv/V)Kp`. Equivalent approved target weights may be supplied. | Ke, market or target weights, Kd and usable tax shield `Ts` when debt weighs > 0, Kp when preferred weighs > 0. **No stored required market operands**. Zero preferred/debt requires explicit weights or claims evidence. Optional book debt proxy with rationale. External for market-calibrated inputs. | Nonnegative weights sum to 1, or market amounts nonnegative with total > 0. `0 ≤ Ts ≤ 1`. Positive WACC with common currency and nominal basis. Include debt-classified leases and account for material NCI in consolidated common equity weights, or use a coherent documented target structure. Distinguish tax capacity from the statutory rate. Generic lender DCF ineligible. | Valuation, `r`, 5 |

### H. Intrinsic valuation

| Name and ID | Exact formula and meaning | Inputs, coverage and derivation | Restrictions and suitability | Profile, result, phase |
| --- | --- | --- | --- | --- |
| Discounted forecast cash flows `pv_forecast_fcff` | `PV_t = FCFF_t / (1+w)^t`; `PV_explicit = Σ(t=1..N) PV_t`. Puts each annual cash flow at the valuation date. | FCFF series and WACC derived above. Historical anchor indirectly required. Optional output breakdown is retained by default. External only via WACC inputs. | Dates must align with the fiscal-year-end valuation date, `1+w > 0` and model WACC > 0. Negative FCFF can discount. Never omit a missing year from the sum. | Forecast + Valuation, `M` per year and total, 5 |
| Terminal value `terminal_value` | `R_(N+1)=R_N(1+g)`; `NOPAT_(N+1)=R_(N+1) × m_terminal × (1−tau_terminal)` for positive terminal EBIT; `reinvestment_rate = g / ROIC_terminal`; `FCFF_(N+1)=NOPAT_(N+1) × (1−reinvestment_rate)`; `TV_N=FCFF_(N+1)/(w−g)`. Values stable operations beyond the horizon. | Final forecast revenue, terminal operating margin, tax rate, return on invested capital, growth and WACC. All derived or assumed. Optional dated nominal long-run growth benchmark/rationale. External only when using external rate or economic benchmark data. | `0 ≤ g < w` for supported stable-growth cases, `ROIC_terminal > 0`, `0 ≤ reinvestment_rate < 1`, terminal NOPAT and FCFF > 0. Sustainable growth and economic/lease reinvestment must be credible. A declining or liquidation model requires a distinct later method. | Forecast + Valuation, `M` at year N and terminal drivers, 5 |
| Present value of terminal value `pv_terminal_value` | `PV_TV = TV_N / (1+w)^N`. Converts value at the horizon to present value. | TV, WACC, year count derived or assumed. Optional terminal share of positive enterprise value as a diagnostic. External only via WACC. | Same WACC as used for explicit cash flows in v1. Positive exponent; terminal restrictions inherit. | Valuation, `M`, 5 |
| Operating enterprise value `enterprise_value` | `EV_operating = PV_explicit + PV_TV`. Values operating assets. | Both PV results. No independent new external input. | Same model, currency, date and scope. Negative modeled EV can be returned as a flagged intermediate given valid inputs, with distress applicability evaluated before publishing intrinsic per-share value. | Valuation, `M`, 5 |
| Net debt adjustment `net_debt_adjustment` | `J_debt = C_excess − D_bridge − L_bridge_included`. Signed contribution to equity value. | Excess available cash, debt, lease claim if separate **gaps**. Derive from classified dated facts; optional approved market-value or book proxy and reconciliation. External market debt valuation when used. | Use cash excluded from operations and available to equity. Use lease flag once, debt claims ≥ 0. Restricted cash and retained operating cash require documented treatment. Do not substitute historical net borrowings as a blanket bridge. | Stock + Valuation, `M`, 5 |
| Ordinary equity value `equity_value` | `E = EV_operating + J_debt + A_nonoperating − NCI − P_claim − other_senior_claims`. | EV, debt adjustment and explicitly assessed bridge items **gaps**. Derive from classified inputs including nonoperating equity stakes, preferred claims and NCI. External valuation evidence if market item required. | Same date/scope, nonoverlapping items by instrument, optional items only when evidenced absent/immaterial or disclosed under supported valuation assumption. Consolidated FCFF values 100% of included subsidiaries. Carry a negative residual as a distress diagnostic. | Valuation, `M`, 5 |
| Intrinsic value per diluted share `intrinsic_value_per_diluted_share` | `E / S_diluted_at_valuation`. Ordinary equity value per valuation-date diluted share. | Ordinary equity and valuation-date diluted count **gap**. Derive count from dated capital structure and approved instrument/dilution policy. Optional reconciliations. External where instrument or pricing calculation needs it. | Shares > 0. Use class and dilution treatment consistent with claim reductions. Phase 5 rejects publishing a negative ordinary intrinsic price when the bridge is in distress, while retaining the signed residual. Approve a separate distress/option model later. | Valuation + Shares, `M/S`, 5 |

DCF purpose and terminal conditions follow operating cash flows discounted at the cost of capital. Align reinvestment with stable growth and keep excess cash and other claims in the equity bridge. [Damodaran on FCFF](https://pages.stern.nyu.edu/~adamodar/New_Home_Page/lectures/fcff.html) · [Terminal value](https://pages.stern.nyu.edu/adamodar/New_Home_Page/littlebook/terminalvalue.htm) · [Equity bridge](https://pages.stern.nyu.edu/adamodar/New_Home_Page/littlebook/valuepershare.htm)

### I. Scenarios and sensitivity

| Name and ID | Exact formula and meaning | Inputs, coverage and derivation | Restrictions and suitability | Profile, result, phase |
| --- | --- | --- | --- | --- |
| Bear case `bear_case` | `DCF(H, assumptions_bear)` evaluating the F–H formulas with the bear assumptions. Downside operating/risk narrative. | Shared historical bundle H and full effective bear assumptions from case inputs or explicit override of shared assumptions. No case stored. Optional rationale. External as underlying valuation requires. | No implied probability or rank guarantee. All baseline comparability constraints apply. Show per-case failure. | Valuation, case breakdown and `M/S`, 6 |
| Base case `base_case` | `DCF(H, assumptions_base)`. Reference set of assumptions. | H and full base assumptions. Case input **gap** until supplied. Optional calibration rationale. External as underlying. | Apply every validation and include expanded assumptions. Keep date/scope aligned across cases. | Valuation, case breakdown and `M/S`, 6 |
| Bull case `bull_case` | `DCF(H, assumptions_bull)`. Upside operating/risk narrative. | H and full effective bull assumptions. No case stored. Optional rationale. External as underlying. | Same formula and base. Flag surprising ordering if all valid, preserve caller labels and actual results. | Valuation, case breakdown and `M/S`, 6 |
| Probability-weighted value `probability_weighted_value` | `Σ p_case × value_per_share_case`. Expected modeled value under stated probabilities. | Three explicit probabilities, three case results. Inputs are assumptions/derived. Optional rationale for mutually exclusive and collectively exhaustive case definitions. External only through the cases. | `p_i ∈ [0,1]`, sum exactly 1 at allowed decimal input precision. Every positive-weight case must succeed. Do not renormalize weights. Enforce same share class/date/currency. | Valuation, `M/S`, 6 |
| WACC versus growth sensitivity `wacc_growth_sensitivity` | For each pair `(w_i, g_j)`, `cell_ij = (Σ FCFF_t/(1+w_i)^t + TV_N(w_i,g_j)/(1+w_i)^N + J_equity) / S_diluted`. | Baseline explicit FCFF and bridge, bounded WACC/growth grids and other terminal drivers. No stored grid. Optional baseline marker. External only through baseline. | Recompute terminal reinvestment for each growth rate. Hold explicit FCFF and other terminal drivers/bridge fixed. Per cell `w_i > g_j`, follow terminal and equity rules. Explicit grid WACC is an override for the cell, with implied breakdown unavailable unless recalibrated. | Valuation, matrix of status and `M/S` cells, 6 |

### J. Relative valuation

| Name and ID | Exact formula and meaning | Inputs, coverage and derivation | Restrictions and suitability | Profile, result, phase |
| --- | --- | --- | --- | --- |
| P/E `price_to_earnings` | `price / trailing diluted EPS`. Price per unit of common earnings. | Dated ordinary share price and diluted EPS **gaps**. Derive EPS from E or use consistently selected reported variant. Optional explicit FY/TTM label. External dated quote. | Price > 0, EPS > 0. Negative/zero earnings `INVALID`. No naive sum of quarterly EPS with changing share bases. | Market + Shares, `×`, 7 |
| EV/EBITDA `ev_to_ebitda` | `market EV / trailing EBITDA`. Operating market value per unit of EBITDA. | Market EV and EBITDA **gaps**. Derive market operating EV from dated market cap plus debt, preferred, NCI and other applicable senior claims, less excluded cash and nonoperating assets. Use EBITDA in B. External quote and market claims inputs. | EBITDA > 0 and market operating EV > 0 for benchmarking. Same lease policy and operating scope. No DCF EV substitution. Unsuitable for generic lender comparisons. | Market + Flow, `×`, 7 |
| P/B `price_to_book` | `price / latest comparable BVPS`. How common equity trades against book value. | Price and BVPS **gaps**. Derive BVPS from E. Optional tangible book variant as separate future metric. External quote. | Price and BVPS > 0. Negative equity yields invalid multiple. Financial institutions may be suitable if book, asset quality and returns are comparable. | Market + Stock + Shares, `×`, 7 |
| EV/Sales `ev_to_sales` | `market operating EV / trailing revenue`. Price of operating enterprise per unit of sales. | Revenue **stored**, market operating EV **gap**, derived as above. External quote and market claim inputs. | Revenue and EV > 0, same scope and normalized revenue recognition. High/low margin structures limit comparison, and lender revenue definitions generally make generic EV/Sales unsuitable. | Market + Flow, `×`, 7 |
| Dividend yield `dividend_yield` | `Σ ordinary cash DPS over trailing 12 months / price`. | Date/class-matched distributions and price **gaps**. Derive from verified per-share payments/split alignment. Optional ordinary versus special breakdown. External quote and possibly dividend schedule. | Price > 0. Policy counts eligible gross cash dividends on ex-date and separates special amounts. Confirmed absence over the complete window may yield zero. Unknown coverage remains unavailable. | Market + Shares, `r`, 7 |

Use the known financial statement at the quote date for point-in-time comparisons. For TTM monetary flows, use four nonoverlapping comparable quarters or FY plus current comparable YTD less prior YTD. EPS TTM needs an equivalent earnings and weighted-share denominator or an independently established reported TTM measure. Compare peers under common accounting and market definitions. [CFA Institute on Price and Enterprise Value Multiples](https://www.cfainstitute.org/insights/professional-learning/refresher-readings/2026/market-based-valuation-price-enterprise-value-multiples)

### K. Future alternative valuation models

| Name and ID | Exact formula and meaning | Inputs, coverage and derivation | Restrictions and suitability | Profile, result, phase |
| --- | --- | --- | --- | --- |
| Dividend Discount Model `ddm` | `Σ DPS_t/(1+Ke)^t + DPS_(N+1)/((Ke−g_D) × (1+Ke)^N)` with `DPS_(N+1)=stable_DPS_N × (1+g_D)`. Values cash distributions to ordinary shares. | Dated/forecast DPS, stable base DPS, equity rate and growth. Dividend/share facts **gaps**. Derive with approved payout and distributable earnings assumptions. Optional regulatory capital and special dividend policy. External for market-calibrated Ke. | `−1 < g_D < Ke`, `Ke > 0`, dividends ≥ 0 and sustainable payout/capital. Useful for stable dividend-paying companies and selected banks or insurers with predictable distributions. | Valuation + Shares, `M/S`, 7 |
| Residual income `residual_income` | Per share `RI_t = EPS_t − Ke × BVPS_(t−1)`; `BVPS_t = BVPS_(t−1) + EPS_t − DPS_t` under clean surplus and stable share base; `V0 = BVPS_0 + Σ RI_t/(1+Ke)^t + RI_(N+1)/((Ke−g_RI)×(1+Ke)^N)`. | Common opening book, EPS/DPS forecasts, explicit stable residual income driver and growth, cost of equity. Book/share and per-share facts **gaps**. Optional clean-surplus reconciling data. External for market-calibrated Ke. | `Ke > 0`, `−1 < g_RI < Ke` when using perpetuity, opening value positive in v1. Stable share base or fully reconciled equity actions and OCI. Often useful for regulated lenders with meaningful book equity and credible returns. | Valuation + Shares, `M/S`, 7 |
| Net asset value `nav` | `NAV_common = Σ fair value of included assets − Σ economic liabilities − NCI/preferred and other prior claims − applicable realization taxes/costs`. `NAVPS=NAV_common / S_close`. | Item appraisals or observed market amounts, dated claims, tax/cost methodology and share count **gaps**. Stored total assets and liabilities are book values. Optional separate going-concern/disposal assumptions. External appraisals/market observations needed unless explicitly supplied and appropriately evidenced. | Disjoint asset and claim sets, correct ownership, purpose and valuation date. Require `S_close > 0` for NAVPS. Report signed NAV when supported. Typical use for property/asset-heavy issuers or holding companies. | Stock + Valuation + Shares, `M` and `M/S`, 7 |
| Normalised earnings valuation `normalized_earnings_value` | `E_norm = Σ w_t × comparable adjusted common earnings_t`; `value_per_share=(E_norm × target P/E) / S_at_valuation`. Weights sum to 1. | Comparable multi-year common earnings and documented adjustments, positive target multiple and period-end share basis. NI **stored concept**, common earnings, adjustment facts and shares **gaps**. Optional earnings cycle selection rationale. External if multiple comes from a dated peer set. | Weights ≥ 0, adjusted base > 0 for a positive earnings multiple, positive share count and defensible period/cycle. Normalize exceptional items only with a reproducible adjustment and matched tax effects. Useful for cyclicals with a representative full cycle. | Compare + Market + Valuation, `M/S`, 7 |

DDM values distributions, while residual income depends on book-equity dynamics. The asset valuation basis must be declared where a model uses fair value. A company can be eligible for more than one model and get separate outputs with their assumptions. [CFA Institute on Dividend Valuation](https://www.cfainstitute.org/insights/professional-learning/refresher-readings/2026/discounted-dividend-valuation) · [CFA Institute on Residual Income](https://www.cfainstitute.org/insights/professional-learning/refresher-readings/2026/residual-income-valuation) · [IFRS 13 Fair Value Measurement](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-13-fair-value-measurement/)

### Phase 3 historical comparison and reconciliation calculations

| Name and ID | Formula and meaning | Inputs and behavior | Profile, result |
| --- | --- | --- | --- |
| Absolute change `absolute_change` | `X_t − X_previous`. Measures signed period difference even when a percentage is meaningless. | Same compatible metric twice. Five stored concepts where suitable. Optional separate percentage for meaningful bases. No external inputs. No comparisons across differing units/scope. | Compare, input unit |
| Significant change `significant_change` | `abs(X_t − X_previous) ≥ T_abs` and, when a percentage threshold is defined, `abs((X_t−X_previous)/X_previous) ≥ T_rel`. | Compatible endpoints, explicit documented nonnegative thresholds, at least one > 0. For a zero or otherwise unusable base, evaluate an independently defined absolute rule or return a missing/invalid percentage and retain it beside the absolute change. Never infer cause. | Compare, boolean and supporting deltas |
| Balance sheet equation check `balance_sheet_reconciliation` | `difference = A − (L + E_reported)`. Check `abs(difference) ≤ declared rounding tolerance`. | Assets and liabilities **stored**; independently reported same-scope equity **gap**. Optional reported rounding scale; otherwise exact comparison only if inputs justify it. No external inputs. Derived equity cannot verify the identity used to create it. | Stock, `M` difference and `PASSED`/`DISCREPANCY` check result |
| Reported-to-calculated EPS check `eps_reconciliation` | `reported EPS − calculated EPS` and `abs(difference) ≤ documented tolerance`. | Matching EPS variants, normalized units and declared reporting precision. Historical data **gap**. No new external input beyond diluted EPS. Round only for the comparison policy, never to hide a discrepancy. | Shares + Flow, `M/S` difference and check result |
| Confirmed restatement delta `restatement_change` | `X_revised − X_original` for the same observation. | Two distinct metric IDs and evidence of a superseding version, never an ingestion order inference. Stored versions partly support it, reliable classification **gap**. No external market data. | Stock or Flow, input unit, both version references |

A reconciliation can be successfully computed and show `DISCREPANCY`. Preserve that finding independently of `CALCULATED`, and apply eligibility rules for downstream use. A multi-year trend returns results per requested window. It does not average or interpolate missing years. [IAS 8 on corrections and comparative restatement](https://www.ifrs.org/issued-standards/list-of-standards/ias-8-basis-of-preparation-of-financial-statements/)

## 4. Contracts, missing data and verification

### Proposed declarations for review

```ts
/** Canonical base-10 text. Percentages use fractions and currency amounts use base units. */
type DecimalText = string;
type StatementScope = 'CONSOLIDATED' | 'STANDALONE';
type ValueUnit = 'CURRENCY' | 'SHARES' | 'CURRENCY_PER_SHARE' | 'FRACTION' | 'MULTIPLE' | 'BOOLEAN';

/** An observed fiscal window, balance-sheet date or modeled fiscal interval. */
type Period = {
  fiscalYear: number | null;
  kind: 'FY' | 'H1' | 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'TTM' | 'AS_OF' | 'UNKNOWN';
  label: string;
  start: string | null;
  end: string | null;
  flowBasis: 'DISCRETE' | 'YTD' | 'UNKNOWN' | null;
  confirmedBy: 'STATEMENT' | 'CHECKED_PROVIDER_METADATA' | 'OFFICIAL_FISCAL_CALENDAR' | 'FORECAST' | null;
};

/** A page reference carries its numbering scheme. Null preserves missing page evidence. */
type EvidenceRef = {
  documentId: string | null;
  documentChecksum: string | null;
  originalUrl: string | null;
  providerSourceUrl: string | null;
  page: { number: number; kind: 'PDF_POSITION' | 'PRINTED_LABEL' | 'PROVIDER_UNSPECIFIED' } | null;
  linkage: 'VERIFIED_VERSION' | 'STORED_URL_MATCH' | 'PROVIDER_CITATION_ONLY' | 'NONE';
};

/** Reporting, acquisition, arithmetic and independent verification are separate claims. */
type Provenance = {
  origin: 'PROVIDER_SUPPLIED' | 'INDEPENDENT_PDF_EXTRACTION' | 'OPERATOR_RECORDED'
    | 'ENGINE_DERIVATION' | 'USER_ASSUMPTION' | 'MODEL_POLICY';
  basis: 'REPORTED_DIRECTLY' | 'DERIVED_FROM_RECORDS' | 'DERIVED_FROM_ASSUMPTIONS'
    | 'DERIVED_FROM_RECORDS_AND_ASSUMPTIONS' | 'FORECAST_ASSUMPTION' | 'MARKET_OBSERVATION' | 'UNDETERMINED';
  provider: 'TICKERNG' | null;
  providerCheck: 'OK' | 'FAIL' | 'UNVERIFIED' | null;
  consistency: 'PASSED' | 'DISCREPANCY' | 'NOT_CHECKED' | null;
  verification: 'INDEPENDENTLY_VERIFIED' | 'UNVERIFIED' | 'NOT_APPLICABLE';
  verificationReference: string | null;
};

/** Public input references resolve to facts or effective assumptions in the same response. */
type InputRef = {
  inputId: string;
  role: string;
  kind: 'HISTORICAL_FACT' | 'MARKET_INPUT' | 'ASSUMPTION' | 'DERIVED_RESULT';
};

/** An input catalog entry preserves the value and lineage used to reproduce the result. */
type InputValue = {
  id: string;
  code: string;
  value: DecimalText | boolean;
  unit: ValueUnit;
  currency: string | null;
  period: Period;
  scope: StatementScope | null;
  statement: 'INCOME' | 'BALANCE' | 'CASHFLOW' | null;
  definition: string;
  shareClass: string | null;
  reported: { value: DecimalText; unit: string } | null;
  metricIds: readonly string[];
  upstreamResultIds: readonly string[];
  evidence: readonly EvidenceRef[];
  provenance: Provenance;
};

/** Identifies the requirement that prevented evaluation and where it could come from. */
type MissingInput = {
  code: string;
  role: string;
  requiredPeriods: readonly Period[];
  requiredScope: StatementScope;
  kind: 'HISTORICAL_FACT' | 'MARKET_INPUT' | 'ASSUMPTION' | 'CALCULATION_DEPENDENCY';
  reason: 'NO_RECORD' | 'INCOMPLETE_COVERAGE' | 'INCOMPATIBLE_CANDIDATES' | 'PERIOD_UNCONFIRMED'
    | 'UNKNOWN_ACCOUNTING_DEFINITION' | 'UNRESOLVED_VERSION' | 'VERIFICATION_REQUIRED'
    | 'MISSING_ASSUMPTION' | 'SOURCE_RESTRICTED' | 'NOT_APPLICABLE' | 'UPSTREAM_RESULT_UNAVAILABLE';
  canDerive: boolean;
  derivationNeeds: readonly string[];
  sourceLimitations: readonly string[];
};

/** One formula evaluation, including operand slots and semantic faults. */
type CalculationResult = {
  resultId: string;
  calculationId: string;
  formula: { version: string; expression: string; definition: string };
  period: Period;
  comparisonPeriod: Period | null;
  scope: StatementScope;
  unit: ValueUnit;
  currency: string | null;
  inputs: readonly InputRef[];
  warnings: readonly { code: string; message: string; inputIds: readonly string[] }[];
} & (
  | { status: 'CALCULATED'; value: DecimalText | boolean }
  | { status: 'UNAVAILABLE'; value: null; missing: readonly MissingInput[] }
  | { status: 'INVALID'; value: null; issues: readonly { code: string; inputIds: readonly string[] }[];
      missing?: readonly MissingInput[] }
);
```

In an implementation draft, narrow the value type by calculation, use literal identifiers from the matrix, and validate the discriminated response shape. Split observations from forecasts by the input `kind`, `basis` and period confirmation. An independently verified issuer figure supplied through TickerNG can be `REPORTED_DIRECTLY`, `PROVIDER_SUPPLIED` and `INDEPENDENTLY_VERIFIED` at once when the verification reference supports it. Existing imports can be provider-supplied and provider-checked yet independently `UNVERIFIED`. A derivation records parent references. Its arithmetic status alone cannot promote verification. `FORECAST_ASSUMPTION` plus `USER_ASSUMPTION` identifies a caller-supplied assumption. Model policies and historical calibration are reported explicitly. An input's provider URL alone can never justify a publisher version claim.

### Selection, status and precision rules

1. **Establish applicability and identity.** Require known accounting definitions for the formula and enough information to apply them. Return `UNAVAILABLE/NOT_APPLICABLE` for an issuer/model combination that has no meaningful measure under the requested definition. An invalid explicitly bound input, such as a debt denominator supplied in the wrong currency, yields `INVALID`. Document selection policy per version and scope. Use the Catalogue profile to suggest a business classification, with reliable classification required for FCFF eligibility. Never hardcode symbols or equate labels across sectors.
2. **Align periods and versions.** Bind facts to identified FY or interim windows and stock dates. Use source-confirmed boundaries, a documented fiscal calendar or reliable provider evidence rather than generating calendar dates from a label. FY flows of documented full fiscal years can be recognized without an interim cumulative flag. A quarterly cash flow can be derived by subtracting prior YTD from current YTD within the same fiscal year only if both share a start, are adjacent endpoints and their source, scope, currency and accounting basis align. A shortened year, fiscal-year change or unreconciled 53-week distortion gets a gap or a disclosed matching policy. Never sum overlapping periods. [IAS 34 Interim Financial Reporting](https://www.ifrs.org/issued-standards/list-of-standards/ias-34-interim-financial-reporting/)
3. **Choose source-backed observations.** Group by issuer, concept/definition, confirmed period, currency, scope and flow basis. Deduplicate safely when values, accounting semantics and versions support equivalence. A material value conflict needs an issuer-confirmed comparator or superseding version, not a sort on insertion date or `restatesId` alone. Prefer comparable figures recast together in an authoritative later filing when eligible. Expose all competing IDs as allowed; preserve original cited versions. A Phase 3 point-in-time mode requires publication timing and availability proof as of the information cutoff. `createdAt` is ingestion time. [IAS 8 on retrospective restatement](https://www.ifrs.org/issued-standards/list-of-standards/ias-8-basis-of-preparation-of-financial-statements/)
4. **Screen verification independently.** Default educational historical access may use licensed, well-defined provider facts with `UNVERIFIED` warnings. A verified-only policy reports `VERIFICATION_REQUIRED` when no qualifying observation remains. Facts with `FAIL` or material discrepancy are excluded; if a failed observation is the explicitly bound operand, return `INVALID` with the discrepancy. `providerCheck=OK` and mapped `consistency=PASSED` are provider-supplied signals. An unspecified provider page is retained as `PROVIDER_UNSPECIFIED`; independent PDF pages are one-based positions. Preserve unverified document links as such and return `null` where a reference is missing. Public payloads carry permitted metadata, never raw passages or source table text. [TickerNG terms on downstream verification and attribution](https://www.tickerng.com/terms)
5. **Evaluate by dependency.** Collect missing requirements for each formula. Protect against zero divisors, nonfinite numbers, wrong units, disallowed signs and inconsistent assumptions before arithmetic. Return `INVALID` for established hard rule failures, including an already invalid prerequisite referenced by a formula. Return `UNAVAILABLE` for absent inputs or unresolved evidence. Maintain a separate limit or failed availability state for confirmed operational provider errors. Failed prerequisites affect their dependent formulas only. Explicit, documented zero is valid where the definition allows it.
6. **Use one decimal policy.** Evaluate from fixed decimal strings through a dedicated, locally configured decimal context. Compare a supported clone of Prisma Decimal with a direct Decimal.js dependency during Phase 1 spikes and use a direct dependency if isolated configuration is unavailable. Do not alter the ORM's global decimal settings. Proposed context is 80 significant digits, round-half-even, with tests against 65-digit database inputs and bounded request magnitudes. Addition/multiplication and `pow` for CAGR preserve guard digits. Quantize only at response serialization under a versioned per-unit policy (proposed maximum 20 decimal places with half-even). Preserve source values, derived operands at calculation precision or their reproducible lineage, and canonicalize signed zero. Future FX is an explicit dated conversion with a source and rate. Phase 1 has no FX conversions.
7. **Keep forecasts identifiable.** Store assumptions in the response from their origin, including effective scenario overrides, dates, units, currency, policy and rationale. Expose historical gaps as historical gaps even when a forecast can use a legitimately chosen future input. A client or future research context can cite existing `resultId`, `inputId`, metric rows and source versions with their status and limitations. It has no basis for filling a null result, elevating a provider check, fabricating a source or substituting its own narrative for the calculation.

## 5. Architecture and integration

### Existing functions and the proposed read seam

| Owner and function | Arguments and returned data | Proposed Analysis use |
| --- | --- | --- |
| `Catalogue.getProfile(ticker)` | Validated uppercase ticker. Returns stored issuer `id`, ticker, exchange, name, sector, aliases and profile metadata. On a miss, configured provider discovery can persist a company. Typed not-found/provider failures. | Call directly at request orchestration. Catalogue remains responsible for issuer identity. `search(parsedStockQuery)` stays the discovery path for free text. |
| `Financials.get(ticker, query)` | `{ year?, period?, statement, scope, limit, cursor? }`, validated defaults `all`, `group`, 20. Returns projected `{ metrics, nextCursor }` with decimal strings and provenance subset. Can discover and persist on a local miss. | Keep existing public behavior. A trusted coverage action can reuse service acquisition later where licensed. The recommended Phase 1 Analysis request uses the read seam below so audit math never relies on pagination or import side effects. |
| `Financials.refresh(ticker, query)` | Same ticker/query, explicitly fetches and persists then returns the matching page. | Trusted ingestion/repair only. No Analysis route calls it. Reuse normalization and permission gates when onboarding approved data. |
| `Financials repository.listMetrics(companyId, filters)` | `{ year?, period?, statement, scope, limit, offset }` filtered by issuer and basis. Returns typed ORM Decimal rows and `hasMore`. | Financials reuses its row projection and query conventions for a bounded bulk read. Analysis receives domain facts through Financials. |
| `Sources.list(ticker, { limit, offset })` | Pages stored metadata and can discover when empty. Returns `{ documents, nextOffset }`. | Existing Financials ingestion path may call it. Analysis does not scan filing lists to guess matches or derive facts from excerpts. |
| `Sources.get(id)` | Version UUID. Returns public metadata, publisher URL/checksum/timing where known, or 404. | Optional for an explicit single-ID detail elsewhere. Analysis's main batch uses Financials references joined to source metadata. Future richer source enrichment would need `readDocuments(ids)` in Sources, scoped and public-safe, only if the projection cannot cover it. |

**Proposed Phase 1 interface, owned by Financials**

```ts
/** Read one bounded set of stored fact candidates and source references by stable issuer ID.
 *  Absence returns empty coverage. Storage errors propagate. No provider call or ingestion. */
readHistory(companyId: string, request: HistoryRead): Promise<HistorySnapshot>
```

`HistoryRead` contains `scope`, `fiscalYears`, requested semantic metric codes and a bounded row limit. `HistorySnapshot` contains candidates, period/definition evidence when available, source version metadata, read timestamp and coverage limitations. For least-surprising missing semantics, return every candidate within the bounded selection or flag the read as incomplete. Read in a single query with existing joins where practical. Filter by supported codes and bounded years. Include eligible undated/unclassified rows for gap diagnostics when they carry a requested year. Unknown-year rows may supply only a bounded metadata diagnostic and cannot be assigned by default. If the safety cap is hit, affected groups return `INCOMPLETE_COVERAGE` until the request narrows or the bounded read can be completed. Phase 1 should pass required periods in one call, including opening and prior-year requirements, rather than loop across metrics.

Later phases need stronger Financials fields for semantic definitions, verified explicit period/scope qualification and issuer-confirmed version lineage, plus narrower reads for dated balance, capital structure, financial market observations and corrections where proven necessary. Finite assumption sets can be request data. Price, benchmark or macro sourcing, if approved, stays behind an owning typed Financials/market-data interface backed by TickerNG. Finance-specific quote/rate adapters have no route into the formula files. Existing rows that lack proof remain usable only when a compatible source context substantiates them. Backfill/ingestion work is separately scoped and permission-gated.

### Alternatives required by the coding style

| Decision | Viable alternative declarations and caller contract | Recommendation and trade-off |
| --- | --- | --- |
| Historical access | **Reuse existing page read.** `get(ticker, query): Promise<FinancialPage>` returns mixed candidate versions and may import. Analysis walks bounded pages per filter and handles provider errors. **Add the local fact read above.** `readHistory(companyId, request): Promise<HistorySnapshot>` batches stored candidates without I/O outside the database. | Choose the local read. The existing method requires cursor, side-effect, period-filter and provider-error knowledge, and per-period calls can multiply HTTP/DB requests. The read seam hides persistence and reuses projections. It requires a small Financials change after Phase 1 approval and defers acquisition of missing facts to the existing owner. |
| Formula execution | **Explicit workflows.** `calculateHistory(request, historicalInputs): HistoricalAnalysis` evaluates named functions in dependency order and reports each operand. **Formula graph.** `evaluateGraph(definitions, inputMap): CalculationResult[]` uses a generic registration schema, dependency resolver and formula callbacks. | Choose named workflows. A graph can support user-defined formulas later, but would impose a DSL or interpretation layer, cycle detection and shared failure plumbing before there is a caller. Explicit functions show math and accounting branches, share a small status constructor where it genuinely reduces duplication, and test through file entry points. |
| Market input acquisition | **Request-driven refresh.** `prepareValuationInputs(companyId, date): Promise<ValuationInputs>` attempts on-demand TickerNG-derived observations behind Financials. **Frozen input snapshot.** `valueDcf(seed, assumptions, bridge): ValuationResult` consumes evidenced facts and typed overrides already assembled for one date. | Freeze inputs per request. A live approach can improve convenience, but couples valuation availability to provider access and complicates reproducibility. Once licensed inputs exist, one amortized Financials read can prepare them before the pure forecast and valuation calls. |
| Model selection | **Sector dispatch.** `selectModel(sector): Model` gives each issuer a default. **Explicit model with applicability.** `assessModel(model, businessProfile, inputs): ModelEligibility` checks accounting context and required data. | Choose explicit model and applicability. Sector alone leaves mixed businesses and ambiguous accounting exposed to bad defaults. Start with a supported DCF method and extend with independently tested alternatives. Ordinary historical analysis remains available wherever the input concepts apply. |

This preserves the feature-based monolith and the Source and Financials ownership of historical truth. The seven planned files require no Analysis repository or durable job state. Existing rate limiting can bound synchronous work.

```mermaid
flowchart LR
  Client --> Routes[Analysis routes and Zod validation]
  Routes --> Controller[Analysis controller]
  Controller --> Service[Analysis service]
  Service --> Catalogue[Company Catalogue]
  Service --> Financials[Financials owned history read]
  Service --> Ratios[Historical ratios]
  Service --> Forecast[Forecasting]
  Service --> Value[Valuation and scenarios]
  Value --> Forecast
  Catalogue --> DB[(PostgreSQL)]
  Financials --> DB
  Sources[Source and Evidence] --> DB
  Financials -. trusted acquisition .-> Sources
  Catalogue -. issuer miss .-> TickerNG
  Financials -. approved acquisition .-> TickerNG
  Sources -. filing discovery .-> TickerNG
```

## 6. File-by-file algorithms

Final target under `src/modules/analysis/`

```text
analysis.routes.ts
analysis.controller.ts
analysis.service.ts
analysis.schema.ts
financial-ratios.ts
forecasting.ts
valuation.ts
```

Signatures describe intended interfaces, with contracts drafted ahead of any code. Internal stages below describe the complete calculation paths. Keep an operation inline if extracting it would only forward arguments or obscure its main workflow. Each eventual function gets a concise comment explaining its meaningful guarantee. MTNN examples use known stored metadata and symbolic inputs for future flows.

### `analysis.routes.ts`

**Purpose and interface**

```ts
/** Register validated, rate-limited Analysis routes for the phases enabled by app wiring. */
createAnalysisRouter(service: AnalysisService): Router
```

**Algorithm.** Instantiate an Express Router and create its controller with the supplied service. Register relative `/stocks/:ticker/analysis` in Phase 1. The rate limiter executes first, then `validateParams(tickerParams)`, `validateQuery(analysisQuery)` and the GET handler. In the appropriate phases add the three POST routes, using their strict body schemas and existing POST/body middleware. Mount the router once under `/api/v1` in `createApp`, before the final 404 and error handler. At each phase, route tests confirm both reachability and distinct validation. Use existing request ID, JSON limit and normalized errors. Weighted-work limits for later synchronous valuation can be tighter than GET using the same limiter interface and bounded input sizes.

**Dependencies and interaction.** Express, existing ticker validation/limiter, Analysis schemas and controller. No provider or database dependency at this seam. **MTNN** `GET /api/v1/stocks/mtnn/analysis?year=2025` enters the GET handler with normalized `MTNN`. Malformed input fails before resolution.

### `analysis.controller.ts`

**Purpose and interface**

```ts
/** Bind parsed requests and serialize outcomes through the existing success envelope. */
createAnalysisController(service: AnalysisService): AnalysisController
```

| Handler | Typed inputs and outputs | Algorithm |
| --- | --- | --- |
| `get(req, res): Promise<Response>` | Validated ticker and `AnalysisQuery`; historical analysis envelope. | Read typed `validatedParams` and `validatedQuery`. Call `service.get(ticker, query)` once. Pass response to `sendSuccess`. |
| `value(req, res): Promise<Response>` | Validated ticker and discriminated `ValuationRequest`; forecast or DCF envelope. | Read validated body. Call `service.value(ticker, body)` once. Publish returned calculations with their original statuses. |
| `scenarios(req, res): Promise<Response>` | Validated ticker and `ScenariosRequest`; three cases and optional weighted result. | Read validated body. Call `service.scenarios(ticker, body)` once. Send success with per-case outcomes. |
| `sensitivity(req, res): Promise<Response>` | Validated ticker and `SensitivityRequest`; baseline and labeled grid. | Read validated body. Call `service.sensitivity(ticker, body)` once. Send success with each cell's status. |

Expected missing or invalid calculations stay in the result body. Typed request-wide errors propagate through Express 5 to the existing handler. Controllers do not catch provider errors, calculate rates, perform ad hoc serialization or call Prisma. **MTNN** The GET handler passes `MTNN` and parsed 2025 filters. Gaps in the 2024 comparison are returned in a 200 result for the resolved issuer.

### `analysis.service.ts`

**Purpose and interfaces**

```ts
/** Assemble one consistent input set per request and coordinate pure calculations. */
createAnalysisService(dependencies: AnalysisDependencies): AnalysisService

/** Resolve issuer and return historical outcomes for the requested annual window. */
get(ticker: string, query: AnalysisQuery): Promise<HistoricalAnalysis>

/** Evaluate a forecast preview or one dated DCF from frozen inputs. */
value(ticker: string, request: ValuationRequest): Promise<ForecastAnalysis | ValuationAnalysis>

/** Reuse issuer and seed inputs for exactly three effective assumption sets. */
scenarios(ticker: string, request: ScenariosRequest): Promise<ScenarioAnalysis>

/** Reuse a prepared projection and equity bridge over a bounded sensitivity grid. */
sensitivity(ticker: string, request: SensitivityRequest): Promise<SensitivityAnalysis>
```

**Shared input preparation.** Call `catalogue.getProfile(ticker)` and keep its stable issuer ID. A Catalogue 404 stops the request and preserves its distinction from a provider failure. Build the needed metric codes and fiscal years from the requested formulas and business applicability. Include the previous fiscal year when a formula needs an opening stock or a comparison. For forecasts request the full base FY, the required closing stock and the dated instrument/ownership view when available. Query `financials.readHistory` once per compatible batch; later market observations can be resolved once through the owning read seam or represented as declared assumptions. Attach selected fact provenance and source references from the projections. Reject an incomplete slice as a complete selection. No per-row document reads. The existing error middleware handles genuine failures. A later optional approved market read failure can be a scoped data limitation when unrelated outputs survive; distinguish confirmed missing from throttled, timed out or restricted data.

**Selection algorithm.** Map requested years/roles to candidate observations. For each group, validate eligibility, normalize declared units and scope identifiers, and check fiscal proof and definition. Track unusable candidates and their reason codes. Retain independently verified or eligible licensed inputs under the requested policy. Compare same-period candidates for duplicate identity/equal amounts and documented version priority. If differing values lack an authoritative selection, produce an unresolved-version requirement with candidate IDs. Check comparability again for cross-period and cross-statement consumers. For each output, expose the exact consumed candidates plus any approved deterministic derivation and original units. Keep this workflow scoped to the request. A Phase 3 revision policy can reuse the same read view with a trustworthy information cutoff.

| Workflow | Detailed dispatch and assembly |
| --- | --- |
| `get` | Determine annual windows from `year` and `years`. Select only released formula IDs requested or available by default. For each requested year, keep the current, prior and opening references as separate slots. Call `calculateHistory` with the prepared slots. Collect results in deterministic year and formula order. Calculate an endpoint CAGR only if selected, expose both endpoint periods and include interval coverage. Deduplicate evidence and input objects by ID while retaining every result's role references. Report requested/observed/comparable coverage and per-status totals. An empty snapshot still yields a usable issuer response with gaps. |
| `value` | Resolve the requested base FY and validate business suitability from the selected model and facts. Build the normalized seed and effective policies. Branch once on `mode`. For forecast preview, call `forecast` and return each period and available component. For DCF, align valuation date and anchors, prepare capital inputs and bridge and call `valueDcf`. Send partial model outputs with missing/invalid dependencies. A genuinely unsupported issuer/model pairing returns a model applicability limitation. Inputs unavailable for an unrelated valuation stage do not remove independent forecast outputs. |
| `scenarios` | Prepare one shared dated input set. Merge common assumptions and one explicit override set per case. Expand scalar drivers into dated arrays, apply each case's numeric rules and preserve the effective assumption set. Call `valueScenarios`. Assemble output in bear, base, bull order and include probability result only when requested. No repeated Financials reads inside the loop. |
| `sensitivity` | Prepare one shared input set and baseline forecast. Validate and retain baseline/axis conventions. Call `valueSensitivity` with the frozen assumptions, forecast and bridge. Return the baseline once, axes in deterministic numeric order and a row/column-indexed status for all requested cells. Avoid copying fact lists into each cell. |

**Dependencies and interaction.** Catalogue, Financials, public-safe source metadata already joined by Financials, schema result types, ratio/forecast/valuation functions. **MTNN** The current stored rows can be listed as coverage for 2025. A strict comparable series cannot prove the FY windows from the available database metadata or supply 2024 data. The service returns those reasons. A later evidence-backed Financials input could allow a ratio to succeed through the same path for MTNN or any other suitable issuer.

### `analysis.schema.ts`

**Purpose and interfaces**

```ts
/** Validate bounded historical query parameters and preserve requested calculation IDs. */
analysisQuery: ZodSchema<AnalysisQuery>
/** Parse the valuation mode and assumption grammar, preserving decimal text. */
valuationBody: ZodSchema<ValuationRequest>
/** Parse shared model inputs and exactly one set of overrides for each named case. */
scenariosBody: ZodSchema<ScenariosRequest>
/** Parse a bounded, unique pair of rate axes for a dated valuation request. */
sensitivityBody: ZodSchema<SensitivityRequest>
```

**Algorithm.** Reuse the `tickerParams` parser from Catalogue. For query strings validate ASCII decimal year/count text before number conversion. Check accepted scope, verification policy and requested IDs. Apply defaults, then check the year window remains representable. Validate strict JSON objects at the route. Validate method, dates and ISO-shaped normalized currency code, require plain finite decimal strings under declared precision/size bounds, and separate dates and counts from finance values. Reject unknown keys in new inputs so misspelled assumptions cannot disappear. Accept a driver scalar or an array exactly length N. Check finite lengths, unique scenario case identifiers and unique numeric axis coordinates after canonical decimal text normalization. Do not coerce JSON numbers into finance arithmetic. Validate assumption structure here. Evaluate economically invalid combinations, including `g >= WACC`, in the owning calculation even when their shapes parse. Keep schema and published result types in agreement.

**Outputs.** Parsed contracts or Zod issues emitted as existing `VALIDATION_ERROR` by the middleware. `CalculationResult`, assumption, input/source references and response shapes are declarations here. **MTNN** `year=2025&scope=group` parses to annual consolidated selection. A missing assumption becomes an identified calculation gap when its slot is optional for partial results. An unparsable amount such as `"0.2%"` produces HTTP 400.

### `financial-ratios.ts`

**Purpose and interface.** Own pure historical math and approved historical derivations. Public entry points consume selected decimal inputs, period labels, exact IDs and preselection gaps. They may compute and add output entries with dependency references. They make no calls to Catalogue, Financials, Sources or HTTP.

```ts
/** Evaluate released historical formulas for each supplied window and endpoint pair. */
calculateHistory(input: HistoricalInputs): HistoricalCalculations
/** Reconcile aligned reported and independently calculated measurements. */
checkHistory(input: ReconciliationInputs): readonly CalculationResult[]
```

| Proposed functions or formula groups | Detailed algorithm for inputs and outputs |
| --- | --- |
| `calculateHistory` | Iterate requested windows in order, precompute shared compatible operands only when a requested calculation needs them and reuse the result by identity. For each requested metric, feed its exact role inputs to the relevant named evaluator. Missing slots and invalid inputs generate independent result records. Put CAGR endpoint analysis after window results and cross-period share/growth evaluation. Return outcomes and fact/derivation references deterministically. |
| `growth(current, prior)` and `compoundGrowth(end, start, elapsedYears)` | Require same metric definition, FY comparability, scope and currency/share basis. For growth classify zero and signed earnings transitions, including recovery and both-loss situations. Return invalid with an optional absolute delta that uses comparable facts. Apply `current / prior − 1` only after checks. For CAGR require positive endpoints and positive true fiscal interval count, divide before raising to the decimal reciprocal exponent, then subtract one. |
| `margins(period)` and `returns(period, opening, closing)` | Match period revenue to each independently available aligned profit subtotal. Derive gross profit only from matching cost of sales, or EBITDA using earnings and already-included D&A. Call the relevant numerator/denominator validation for each. For ROA match stock endpoints to the earnings window, require both assets positive and average. For ROE choose a labeled total/common variant, derive total equity for each stock date only from the same version's assets and liabilities where needed, check both equity balances, average and divide. Retain the exact cited stocks and income. |
| `cashFlow(period)` | Read signed operating cash and normalize only proven purchase signs. Add complete cash purchase components once, subtract from OCF for simplified FCF, divide separately by compatible revenue or earnings for margins and cash conversion. A missing CapEx fact leaves OCF and conversion eligible. |
| `financialHealth(period, closing)` | Resolve debt and lease components from identified, nonoverlapping classes. Compute total borrowings, total leases and each net measure with the correct available cash. Align debt/equity balances and calculate book leverage, then test current/quick liquidity operands. For coverage, match operating EBIT separately to gross finance costs and strict interest, retaining two denominators. Verify each sign and denominator before dividing, preserving negative operating shortfalls where the formula allows. |
| `perShare(period, opening, closing)` | Show any eligible reported EPS as its own observation. For calculated EPS align ordinary earnings and weighted shares and emit basic and diluted results separately. For diluted use complete eligible adjusted numerators and denominator or report the components missing; never infer unchanged share count from a lack of identified instruments. Align class and split basis for book value/share, movement and denominator dilution. Emit unit, scope and applicable share convention beside each. |
| `checkHistory` | Reuse comparable observations before arithmetic. For each requested reconciliation independently find reported amounts and statement precision. Compute signed difference and apply the exact disclosed tolerance. Add selected reference IDs and `DISCREPANCY` when needed. For restatement compare only documented original and revised observations. For a trend, evaluate adjacent compatible windows and material-change rules. Keep chronology, absence and invalid percentages visible alongside the absolute delta. |

**Operations shared by those functions.** A small result builder can construct the common output. Formula functions own their mathematical guards and pass their used operands and limitations explicitly. Currency normalization, fiscal selection and source enrichment stay upstream. **MTNN** `growth` gets two slots for relevant yearly revenue. With a missing prior observation it returns `UNAVAILABLE` and requests FY2024 proof. Gross margin asks for a gross profit input or compatible cost of sales independently. The same identical code returns a valid result for another issuer with eligible observations.

### `forecasting.ts`

**Purpose and interfaces**

```ts
/** Forecast annual operating lines, preserving individual dependency failures. */
forecast(seed: ForecastSeed, assumptions: ForecastAssumptions): ForecastResult
```

`ForecastSeed` supplies confirmed full FY end, scope, currency, initial revenue, historical opening NWC or an explicit gap and evidence. `ForecastAssumptions` supplies a model/currency/lease convention, N, and scalar or per-year decimal drivers for revenue growth, EBIT margin, operating tax, D&A, economic CapEx and NWC. `ForecastResult` contains annual outputs by component, typed statuses and effective assumptions.

1. Confirm base/future intervals and assumption scope/currency. Order forecast intervals from 1 to N with the issuer fiscal calendar and retain timing. An ineligible starting period leaves dependent forecasts unavailable and exposes the missing period metadata. Validate the provided assumptions in their owning branches. Expand a scalar only when the caller uses that shorthand. Apply no implicit growth or tax rates.
2. For each year, read prior revenue, then calculate new revenue with `1 + growth`. If revenue fails, propagate the status to dependent lines and keep the independent margin and tax-rate assumptions visible. Apply the explicit margin to produce signed EBIT. Calculate operating taxes with `max(EBIT,0) × taxRate` and subtract them for NOPAT. Compute D&A only when it matches the forecast EBIT definition. Multiply normalized revenue by the economic CapEx and working capital rates to get the projected amounts.
3. Subtract previous operating NWC from current operating NWC. In year 1 use the evidence-backed comparable base closing NWC. If unavailable, mark `forecast_delta_nwc` and `forecast_fcff` unavailable for year 1 and retain other computed lines. Later years can use two forecast stocks and succeed separately. Update previous inputs with their statuses so later dependencies remain explicit.
4. When NOPAT, D&A, CapEx and change in NWC succeed, add/subtract them per F. Record sign conventions, lease/distribution policy and all used assumptions and projected operand references. Keep an FCFF deficit as valid. Return every requested year and component even if a full DCF will later be unavailable.

**Dependencies and interaction.** Shared proposed contracts and decimal arithmetic; called by Analysis service for preview and by Valuation when a scenario needs fresh forecasts. Holds no historical read dependencies. **MTNN** When eligible FY revenue can be sourced, a disclosed assumed growth `g_1` yields symbolic `R_0(1+g_1)`. The configured snapshot does not prove the base interval or provide operating NWC. It cannot ground a complete forecast today.

### `valuation.ts`

**Purpose and interfaces**

```ts
/** Price a dated eligible forecast and attach the full cost-of-capital and equity bridge. */
valueDcf(input: DcfInputs): ValuationResult
/** Evaluate three independent case assumptions on one dated fact snapshot. */
valueScenarios(input: ScenarioInputs): ScenarioAnalysis
/** Revalue a fixed explicit forecast over all WACC and terminal-growth pairs. */
valueSensitivity(input: SensitivityInputs): SensitivityAnalysis
/** Return supported trailing market multiples from aligned market and historical facts. */
relativeValuation(input: RelativeInputs): readonly CalculationResult[]
/** Apply a selected business-appropriate equity valuation with explicit method inputs. */
alternativeValuation(input: AlternativeModelInputs): AlternativeValuationResult
```

| Function or private operation | Inputs, processing sequence and outcomes |
| --- | --- |
| `valueDcf` | Accept date/currency, business profile, forecast inputs or an already prepared matching forecast, dated capital assumptions, terminal assumptions and bridge. Check applicability and fiscal timing. Build or reuse `forecast`. Compute cost of capital, explicit PV, terminal drivers/PV, operating EV, signed net debt adjustment, ordinary equity and per-share results in dependency order. Independent capital, terminal-driver and bridge checks can still execute if forecast values are missing. Carry unavailable/invalid inputs with the originating stage and package a result breakdown with formula versions. |
| `costOfCapital(capitalInputs)` | Resolve nominal currency, valuation date, benchmark tenor, beta and ERP components. Compute CAPM Ke with explicit risk premium treatment. Select exactly one cost-of-debt method, validate contemporaneous marginal input or apply the historical expense/debt proxy if explicitly elected. Resolve weights from target weights or market amounts. Validate total and each component; evaluate `Kd`, `Ts` and `Kp` only for positive applicable weights. Multiply the cost inputs by their weights and sum in decimal arithmetic. Return all rates, choices and warnings for proxies. |
| `discountForecast(forecast, wacc)` and `terminalValue(lastRevenue, terminal, wacc, horizon)` | Loop over all N forecasts in chronological order. For each eligible FCFF compute its period discount factor and PV. If one year fails, preserve successful individual years and block the complete sum. Validate terminal growth, terminal margin/tax/ROIC and `g < w`. Compute stable year revenue/NOPAT, implied reinvestment, FCFF, TV, then its PV at N. Add explicit and terminal PV only when both succeed. Expose a high terminal-contribution warning where disclosed policy provides a threshold, and annotate when a negative explicit PV makes the ratio misleading. |
| `equityBridge(enterpriseValue, items, shares)` | Group dated bridge entries by unique claim or asset ID, apply positive gross balance conventions and enforce nonoverlap with operating cash flows and other entries. Use excess cash only, subtract debt including lease liabilities in the elected policy, then apply nonoperating assets, minority/preferred and other claims. Require a coverage declaration for each material category before using zero. For options/converts, decide denominator versus claim deduction from the disclosed dilution policy and prevent counting an instrument in both. A signed negative ordinary residual is retained. Per-share requires a positive dated diluted count and a supported going-concern residual; a negative residual makes that publication invalid. |
| `valueScenarios` | For each named case, call `valueDcf` with the frozen base data and its effective assumptions and keep the case output regardless of sibling status. If all three are valid but ordered unexpectedly, record warning without sorting results. If probabilities were submitted, validate their domain and sum and accumulate `p × value` for positive weights only. An unavailable or invalid positive-weight case prevents a weighted value. A zero-weight case retains its own result and contributes an explicitly weighted zero. |
| `valueSensitivity` | Check a frozen explicit forecast, terminal inputs and consistent bridge. Loop outer WACC axis and inner growth axis. Check each cell's rate constraints before exponentiation. Cache explicit PV by WACC within the request when useful. Recompute terminal cash flow and discounting for the pair, then apply the same bridge and shares. Preserve `INVALID` cells where growth reaches/exceeds WACC and `UNAVAILABLE` where prerequisites are missing. Mark the center/reference case only if actual baseline rates occur on both axes. |
| `relativeValuation` | Bind quote to issuer, date and class. Select eligible FY/TTM earnings, EBITDA, sales, balance sheet and trailing distributions independently. Derive market operating EV once using date-aligned market capitalization and bridge values. For each J formula check its own denominator and its eligibility and return results independently. Label actual fiscal period lengths, staleness and trailing conventions. |
| `alternativeValuation` | Dispatch on the explicit supported model. DDM projects and discounts payouts, then a supported continuing payout. Residual income rolls forward compatible book value, deducts the equity charge each year and discounts residual economics plus terminal residual income. NAV sums nonoverlapping appraisals, claims and costs to dated equity and shares. Normalised earnings validates and weights comparable adjusted common earnings, then applies the supplied/sourced multiple and divides by the dated share count. Each follows K guards, returns its own component breakdown and exposes inappropriate or unsupported business/accounting inputs. |

**Dependencies and interaction.** Uses Forecasting for operating projections and only validated prepared inputs from the service. Shared evidence, formula and status contracts come from Analysis schemas. **MTNN** Given a hypothetical completed operating snapshot and independently sourced debt/share inputs, the service could run bear/base/bull sets or choose a WACC/growth grid. A cell where the growth axis equals WACC is invalid even before testing an otherwise missing historic bridge. No valuation output for MTNN is claimed by this audit.

## 7. Request lifecycle and API contracts

### Historical lifecycle

1. Express handles `GET /api/v1/stocks/:ticker/analysis`, applies the request limit and validates ticker/annual selectors.
2. Analysis resolves the issuer through Catalogue. A local hit reads PostgreSQL. A cold exact match may invoke Catalogue's configured TickerNG fallback and persist the profile there. A confirmed missing issuer returns 404.
3. Financials reads the bounded set of historical candidates for the stable company ID, requested scope and periods, including comparison or opening balances. The read path does not trigger provider discovery.
4. Analysis checks coverage, reporting periods, stock/flow basis, definitions, version and numeric-unit eligibility. It selects supported calculations and collects gaps per formula.
5. Historical functions run pure Decimal operations, retaining source/metric references. Versioned result descriptors and warnings explain meaningful sign changes, provider verification and basis issues.
6. The service assembles issuer identity, coverage, input/assumption catalog, results and references. It distinguishes a resolved company with no usable history from an unavailable database/provider and a genuinely unknown company.
7. Controller sends HTTP 200 with calculation states, or centralized errors for request-wide faults. A source link can point to the same underlying document version that supported a result. Missing page/verification is disclosed.

### Forecast, DCF and scenario lifecycle

1. Validate the POST schema, model mode, body size and bounds. Resolve issuer, base period, `valuationDate` and applicability. Select a qualifying `baseYear` snapshot.
2. Assemble only the historical, forecast and capital inputs requested by the model. Optional future provider-backed market reads enter only through the configured owner, with timestamps/approval. Use explicit assumptions where allowed and keep them distinct from facts. `informationCutoff` is the time at which inputs were knowable or frozen. In Phase 5 require fiscal-year-end valuation date. If financial evidence was published after that date but before the cutoff, label the run retrospective. A point-in-time claim requires proven public availability by that date, and requests claiming this mode return an unavailable coverage outcome when proof is missing.
3. Calculate annual forecast components for the requested horizon. Return them immediately for `mode=forecast`. For DCF compute capital costs, explicit cash flow PV, terminal value and PV, operating EV and the valuation-date equity bridge.
4. For scenarios prepare company/history once, then calculate each effective case as a pure workflow. For sensitivity prepare the explicit cash flows and bridge once, re-evaluate terminal/discount math for each pair and preserve all outcomes. These internal loops perform no external retrieval.
5. Return method, valuation timing, explicit effective assumptions and case/grid results. Clients can reproduce outputs using the referenced observations and formula version. User-supplied forecasts stay separate from historic records and calculations are ephemeral.

### Endpoint contract proposal

Paths include the application's existing `/api/v1` prefix. DTO examples and declarations below describe prospective wire behavior. The app's size limit and envelope conventions apply to all requests.

| Request | Accepted inputs | Success `data` |
| --- | --- | --- |
| `GET /api/v1/stocks/:ticker/analysis` | Required `year` four-digit fiscal anchor. `scope=group\|company` defaults `group`. `years` 1–10 defaults 2, counts anchor and preceding displayed years. `verification=allow_unverified\|verified_only` defaults `allow_unverified`. Optional comma-separated `calculations` limited to released IDs, deduplicated and bounded to 24 selected IDs | `{ company, request, coverage, periods, results, inputs, assumptions: [], sources, limitations, formulaSetVersion, evaluatedAt }`. One extra earlier year may be read for opening and prior values. CAGR uses earliest requested through anchor and is unavailable if endpoints or true elapsed interval are unproven. No row pagination because this is a bounded analytic window. |
| `POST /api/v1/stocks/:ticker/valuation` | Body `{ mode, model, baseYear, scope?, currency, horizon, assumptions, valuationDate?, bridge?, informationCutoff? }`. `mode=forecast` has operating assumptions only and `model=operating_fcff`. `mode=dcf` requires `model=fcff_dcf` and a valuation date. Future alternative models each extend the model discriminant with their own input contract when released. | Shared references, coverage and assumptions. Forecast mode returns `forecast.years` with component results, including missing lines. DCF additionally returns `capitalCosts`, `discountedCashFlows`, `terminal`, `bridge`, `enterpriseValue`, `ordinaryEquityValue` and `intrinsicValuePerDilutedShare`, using calculation result objects. |
| `POST /api/v1/stocks/:ticker/valuation/scenarios` | Same DCF base info, one common assumption/bridge set, `cases` with `bear`, `base`, `bull` override objects and optional `probabilities` keyed by the three names. Overrides use typed whole-field replacement, including full arrays. | Common history, `cases` with expanded effective assumptions and per-case breakdowns, optional `probabilityWeightedValue`, and warnings. Cases share date, currency, scope and class. |
| `POST /api/v1/stocks/:ticker/valuation/sensitivity` | Same DCF body with `waccValues` and `terminalGrowthValues`, 1–9 distinct decimal strings each, up to 81 cells. | `baseline`, `axes`, `cells`, assumptions/evidence and gaps. Cells reference indexes and label per-cell implied rate, growth and result. Rows and columns sorted numerically. This is a model sensitivity surface, not a pricing feed. |

**Operating assumptions.** Each projection driver accepts a plain decimal string or exactly N decimal strings. Use `revenueGrowth`, `operatingMargin`, `operatingTaxRate`, `depreciationToRevenue`, `economicCapexToRevenue` and `operatingNwcToRevenue`. Use `nominal` and `leasesAsDebt` policy identifiers for the initial DCF. The DCF adds a discriminated cost-of-debt basis, CAPM inputs, capital-weight basis, tax shield, and terminal `{ growth, operatingMargin, operatingTaxRate, roic, rationale? }`. `bridge` accepts identified and dated eligible amounts with declared roles, coverage, supported valuation claim policy and shares. As a Phase 5 proposal, inputs beyond factual records can be supplied as explicitly modeled valuation assumptions where permitted. The API will never relabel those assumptions as reported historical debt, cash or shares.

**Bounds.** Require `year` to support requested prior periods, horizon 1–10, valid dates, and structural exclusivity for input branches. Rate axes and probabilities use fractions as decimal text. Calculation rules govern signs, weight sums, debt and lease policy, economically justified terminal constraints and applicability. Omitted finance parameters on a partial-capable request produce calculation gaps. Structurally malformed payloads, unknown methods, ambiguous input branches, invalid date syntax and bounds errors return 400. The 16 KB global body cap applies as currently configured. There is no persistent change or pagination for one forecast, case set or sensitivity grid.

**Error contract.** Return 200 for a valid request and known issuer with partial or unavailable calculation results. Use `INVALID` to report semantic violations such as negative denominators, inconsistent currency, or a terminal growth rate above discount, with reasons in the relevant result. Preserve existing 404 for confirmed issuer absence, `409` for an eventual conflicting explicit revision request if necessary, `413` for body limits, `429` for app throttling and `502/503/504` for request-blocking provider failures. Unclassified unexpected errors use existing safe 500 handling. No success envelope carries secrets or raw source text.

**Example of one MTNN historical result**

```json
{
  "calculationId": "revenue_growth",
  "formula": { "version": "1", "expression": "R_current / R_prior - 1", "definition": "Comparable annual revenue growth" },
  "status": "UNAVAILABLE",
  "value": null,
  "unit": "FRACTION",
  "currency": null,
  "scope": "CONSOLIDATED",
  "missing": [
    {
      "code": "REVENUE", "role": "current", "kind": "HISTORICAL_FACT",
      "requiredScope": "CONSOLIDATED", "reason": "PERIOD_UNCONFIRMED",
      "requiredPeriods": [{ "fiscalYear": 2025, "kind": "FY", "label": "FY2025", "start": null, "end": null, "flowBasis": null, "confirmedBy": null }],
      "canDerive": false, "derivationNeeds": [], "sourceLimitations": ["Stored facts lack confirmed fiscal boundaries"]
    },
    {
      "code": "REVENUE", "role": "prior", "kind": "HISTORICAL_FACT",
      "requiredScope": "CONSOLIDATED", "reason": "NO_RECORD",
      "requiredPeriods": [{ "fiscalYear": 2024, "kind": "FY", "label": "FY2024", "start": null, "end": null, "flowBasis": null, "confirmedBy": null }],
      "canDerive": false, "derivationNeeds": [], "sourceLimitations": ["No FY2024 facts in the inspected snapshot"]
    }
  ]
}
```

This excerpt omits common top-level result fields for readability. It illustrates the proposed Phase 1 policy applied to the observed stored metadata.

## 8. Implementation phases

| Phase and objective | Functions and files affected | Financial inputs and dependencies | Tests and completion gate | Risks and limitations |
| --- | --- | --- | --- | --- |
| **1. Historical growth and profitability**. Annual traceable results for any eligible issuer. | First five target files as needed. Historical GET/controller/service/schema, `calculateHistory`, growth/CAGR, margins, ROA and total ROE. Minimal Financials-owned local read interface and app mount. | Existing revenue, NI, assets/liabilities and scope, dated periods and comparable records. Gross profit, EBIT and D&A/EBITDA can be enabled with approved facts. Typed fixtures prove formulas whose production facts are unavailable. | Pure formula tests, decimal fixtures, service selection and API partial paths. Emit accurate calculations where eligible and explicit gaps where insufficient. Demonstrate multiple eligible issuer shapes and current MTNN metadata limitations. | Historical dates and attribution absent, only one FY in the inspected DB, quality limits and missing gross/operating/EBITDA operands. No broad production claim based on synthetic fixtures. |
| **2. Cash flow, debt and financial health**. Add operating cash conversion, simplified FCF, CapEx and liquidity. | Extend `financial-ratios.ts`, service/schema and Financials fact coverage. Add cash, debt, lease, interest and liquidity evaluators. | OCF and revenue/NI available as concepts. Need cash CapEx, financing debt and maturity splits, lease and cash definitions, current assets/liabilities and defined earnings/interest. | Verify exactly-once lease/borrowing treatment, gross finance versus strict interest and independent partial results. Evidence-backed CapEx, claims and liquidity definitions required for live results. | Financing disclosure differences, cash restrictions and issuer classification. |
| **3. Comparisons and data quality**. Add per-share data, comparative resolution and significant changes. | Expand `financial-ratios.ts`, `analysis.service.ts`, `analysis.schema.ts` and Financials semantics/read interface as justified. Add `checkHistory`, EPS/dilution, trend and restatement comparisons. | EPS notes, attributed earnings, equity, weighted and period-end shares, split/events, date-qualified revision provenance, verification evidence. Sources may need a batch metadata interface if joined references prove insufficient. | Test multi-year windows, mismatched periods/scope, multiple revisions/cutoffs, gross mismatch and dilution. Return both original and revised reference chains for a confirmed case and refuse unresolved conflicts. | Existing restatement pointers are heuristic. Dates may make true point-in-time coverage impossible for legacy rows. |
| **4. Financial forecasting**. Produce annual operating assumptions and FCFF. | Add `forecasting.ts`. Extend Analysis schema/service/controller/routes for forecast preview of valuation POST. | Confirmed full FY revenue, operating NWC, forecast rates and explicit tax/lease policy. Add calibration only as approved evidence permits. | Verify annual roll-forward, signs, tax loss policy, missing opening NWC, later-year independence and arithmetic. An eligible anonymized worked case reproduces forecast FCFF line by line. | Forecast assumption choices dominate results. Generic FCFF applicability is business-dependent. |
| **5. Intrinsic valuation**. Price eligible operating businesses and expose bridge. | Add `valuation.ts`, CAPM/debt/WACC, PVs, terminal/bridge/per-share, and DCF branch of Analysis POST. | Phase 4 complete FCFF, dated capital inputs, terminal ROIC/growth/tax, claims and diluted shares. Approved market/assumption input decision and dated evidence. | Worked valuation, WACC/currency alignment, terminal restrictions, options and NCI double count, negative residual, lack of share coverage. Every final value is reproducible from the provided input set. | Rates and mature reinvestment uncertainty, same-year-end convention, market and license dependency, material claim coverage. |
| **6. Scenarios and sensitivity**. Compare explicit cases and defensible rate grids. | `valuation.ts`, service/schema/controller/routes. Implement `valueScenarios`, `valueSensitivity` and optional weighted aggregation. | Phase 5 plus case overrides/probabilities, dated common assumptions and rates grids. | Base matches standalone DCF. Test invalid/borderline cells, zero weights, incomplete cases, near-terminal gaps and provider-call counts. Enforce bounds and preserve independent outcomes. | Scenario labels do not guarantee rank. Very narrow WACC-growth spreads amplify sensitivity. |
| **7. Valuation cross-checks and model selection**. Apply appropriate relative and alternative models. | `relativeValuation`, `alternativeValuation` and model applicability rules, Analysis request types and approved Financials market read if needed. | Dated prices/market cap, trailing EPS/EBITDA/revenue/distributions; model-specific common equity, regulatory/payout, appraisals, normalized multi-year earnings and peer inputs. | Reconcile external quote basis and timing, compare model-defined calculations with verified manual cases, prove an eligible alternate and explicit ineligibility for unsuitable instruments. Test independently for each model before release. | Upstream historical/quote coverage, licensing and different issuer business models. Bank/insurer architecture uses suitable equity-centric models when supported. |
| **8. Full engine validation**. Verify end-to-end reproducibility and operating performance. | Harden seven Analysis files and existing seams as needed. Add regression suites and test documentation required by verified gaps. | Controlled fixtures across industries and financial conditions, permitted historical audit cases and frozen assumptions. | Run lint, typecheck, build, Vitest, Supertest/disposable PostgreSQL, Prisma validation and coverage/latency checks. Reproduce reference cases, partial API results and dated source chains. | Statistical confidence and forecasting accuracy are outside formula correctness. Shipping coverage remains limited to licensed, sufficiently characterized data. |

## 9. Testing and validation

### What to test in each layer

| Layer | Specific behaviors and examples |
| --- | --- |
| Pure unit, Vitest under `tests/unit/` | Exercise the owning named calculator through its input/output interface. Table-driven cases for every formula and each distinct invalid outcome: zero denominators, earnings crossing zero and positive-to-zero behavior, negative or mixed equity, negative OCF and FCFF, known unit/scope or currency incompatibility, absent input and explicit zero. Use maximum supported fixed decimal amounts and tiny rates, half-even output, high precision division and CAGR powers, exact zero normalization, date alignments and as-of shares. Verify signs of cash purchases, the debt/lease bridge counted once, included interest definitions, share dilution and split conditions. Test tax rates outside range, absent operating NWC, lost forecast dependency, WACC/growth stationary constraints, `g = WACC`, close-but-valid spreads, negative residual and invalid probability totals. Check sensitivity not relying on order or rounded grid values. |
| Service integration, Vitest | Inject Catalogue and Financials seams. Verify one prepared read, stable IDs, no Analysis call to TickerNG, known issuer with partial projection, and use of related source IDs. Test source/date/scope candidate filtering, identical duplicates, explicit restatement chains and conflict without trusted lineage. Verify provider `OK` and independent verification remain distinct and failed inputs cannot silently qualify. Confirm applicability dispatch for operating businesses, lenders and asset-based businesses. Use a non-calendar fiscal-year case, an interim YTD case and a 53-week comparability case. Freeze the evaluation clock and snapshot timestamps. |
| API, Supertest under `tests/integration/api/` | Use `createApp` with provider mocks at the boundary. Test ticker and Zod query/body checks, correct mount/version, exact response/error conventions, selected calculation sets and no disclosure of passages/secrets. Confirm 200 for partial and empty history, a supported forecast with independent gaps, and 404 vs typed provider failures on company resolution. Confirm grids and case requests are bounded and scoped. Run DB-writing integration suites only against a dedicated migrated disposable database with existing `RUN_DB_TESTS` convention. |
| Financial worked-example verification | Independently hand-calculate and reproduce approved fixtures or permission-cleared filings. Tie each input to the exact period, basis, file version, page reference kind and formula. Verify scenario baseline equals single valuation when effective inputs match. Calculate one sensitivity cell by a separate spreadsheet or decimal tool, with higher growth and consistent reinvestment. Run a mixed-currency rejection and a bad restatement comparator, plus a bank/insurer case with separately tested DDM or residual income eligibility when Phase 7 exists. |

### Illustrative worked examples for future tests

- **Fictional operating issuer, historical.** Comparable revenue goes from 100 to 120, yielding 20% growth. A two-year revenue move from 100 to 121 gives 10% CAGR. A loss of −5 to profit of 8 produces a 13-unit positive absolute movement and `INVALID` percentage growth. With annual NI 8, opening/closing assets of 100 and 140 yield ROA `8/120`. Same-version liabilities of 75 and 85 yield opening/closing total equity 25 and 55, so matching total-basis ROE is `8/40 = 20%`. Without a prior asset balance, ROA is unavailable and a net margin can still succeed.
- **Fictional operating issuer, one-year forecast and DCF.** Monetary inputs below are in millions, share counts in millions, and the expected per-share value is in base currency per ordinary share. Base/forecast revenue 100, EBIT margin 20%, operating tax 25%, D&A 5, economic CapEx 6, NWC 10 then 11 produce `FCFF_1 = 15 + 5 − 6 − 1 = 13`. With `Rf=4%`, `beta=0.8`, `ERP=10%`, Ke is 12%. Weights 75% equity and 25% debt, Kd 5% and usable debt shield 20% give WACC 10%. With terminal growth 2%, margin 18.75%, tax 20% and terminal ROIC 10%, terminal NOPAT is 15.30, reinvestment 3.06, terminal FCFF 12.24 and `TV_1=153`. Enterprise value is `(13+153)/1.10 ≈ 150.9091`. With debt 40, excess cash 10, evidenced absence of other material claims/adjustments and diluted shares 10, modeled share value is ≈12.0909. Schedule all figures on their proper dates and declare lease policy. The FCF check for this case separately uses reported OCF and cash CapEx when supplied.
- **Real coverage example.** MTNN's stored records demonstrate the need to preserve incomplete timestamps, flags and original references. There is no worked MTNN growth or DCF number in this report. Use verified and permitted statements later for a separate financial reconciliation, alongside fixtures across issuer types.

### Checks performed during Phase 0

| Check | Result |
| --- | --- |
| `node node_modules/typescript/bin/tsc --noEmit` | Passed. |
| TypeScript build emit through the compiler API, with in-memory output | 184 outputs emitted with zero errors. |
| `node node_modules/eslint/bin/eslint.js .` | Passed. |
| `vitest run` via the installed binary with `RUN_DB_TESTS=false` | 22 passed, 15 skipped across 8 files. Database-writing integration cases were skipped. |
| `prisma validate` via the installed binary | Passed. |
| Read-only PostgreSQL query of `_prisma_migrations` and financial/source coverage | Succeeded on retry. Confirmed all five applied migrations. |
| `docker compose config --quiet` | Passed with an access warning for the user-level Docker config file. |
| Decimal worked example and report structure checks | Reproduced the sample WACC, FCFF, terminal value, EV and per-share value. Validated local links, JSON example and table structure. |

Checks used installed tooling. The machine's Node is v26.14.0, while the repo documents and builds with Node 22. Native `pnpm` could not use its pinned local engine store because of a permissions error, so checks used installed workspace binaries. No live TickerNG authentication, disposable database suite, or PDF re-extraction was performed.

## 10. Decisions and Phase 1 recommendation

### Resolve during the relevant phase

| Decision or unresolved dependency | Consequence and ownership |
| --- | --- |
| Fiscal-period proof and earnings definitions | Financials must expose enough reliable metadata for annual comparisons. Determine which proof the provider and original sources can support and how legacy rows get qualified. MTNN's current imported dates are absent. This applies catalogue-wide. |
| Provider rights and availability | Confirm plan entitlement, persistent storage of selected facts, attribution, permitted derivative/public display, and separately licensed excerpt retention. Validate actual API shapes and rate limits before mounting optional acquisition. |
| Source revision and evidence trust | Define official restatement versus import correction, point-in-time availability and exact-version verification. Preserve both histories without using the current heuristic pointer as authority. |
| Model policy | Confirm the nominal fiscal-end DCF convention, issuer applicability, economic lease reinvestment, tax/loss and stable ROIC assumptions, share-class treatment and book proxy policy before Phase 5. Use industry-specific eligibility and account for material mixed businesses. |
| Decimal context and serialization | Agree the isolated precision context, output scale by unit and fixed decimal response format. DB storage precision and upstream JSON numeric precision constrain historical reproducibility. |
| Storage | Keep permitted historical facts with normalized and reported values, period/scope, accounting definition, verification state and exact evidence/observational lineage where available. Keep a document version when it supports a fact or citation. Compute ratios, projections, intermediate values and grids per request. Future saved/shareable analyses may justify a compact record of selected input or fact IDs, effective assumptions, date, model/formula version and the exact headline result if audit or replay requires it. Decide retention, access and replay behavior from that use case before adding a repository or tables. |

### Recommended first implementation

1. Approve the local-first annual read interface, result statuses and decimal conventions. Add the small Financials-owned read seam and the historical route with comments first. Reuse Catalogue and source-linked projections. Keep the initial issuer filters generic and use a single requested scope per run.
2. Deliver revenue and net income growth, revenue/positive-net-income CAGR, net margin, ROA and labeled total-basis ROE. Include the result slots for gross, operating and EBITDA margins with precise gaps for unknown operands. Enable each Phase 1 margin with approved supporting inputs when available. Use synthetic cross-issuer fixtures for formula work and an explicitly limited live coverage check.
3. Accept completion when suitable inputs produce reproducible results, known missing/invalid inputs only affect their dependents, and the MTNN case explains why annual comparisons are currently unavailable. A live coverage feature that acquires or qualifies missing inputs belongs in Financials with approval for the facts, not the calculator. Confirm observed date/definition coverage before promising complete results for any issuer.

### Starting point for the storage discussion

- **Historical facts.** Retain a licensed fact when a supported calculation, reconciliation or citation needs it. Its normalized value, reported unit, reporting basis and evidence version make it usable later. Define fact identity before deduplicating. A genuinely revised amount or the version previously cited can still matter.
- **Analysis outputs.** Compute results with the recorded inputs and formula version. A normal request does not need to persist every operand copy, discounted cash flow, scenario or sensitivity cell.
- **Saved analyses.** Start with the user action that needs persistence, such as reopening or sharing a valuation. That determines whether saving fact references and effective assumptions is enough, or whether the original headline value must also survive formula and evidence updates. Access, retention and replay are part of that decision.

Phase 1 implementation starts after explicit approval of this design. The storage decision can proceed as a separate review of which facts and versions are useful enough to retain and what would justify saving an analysis run.

## 11. Phase 1 execution map for approval

This section records the approved historical analysis design. Sections 1–10 record the earlier audit and proposal. The implementation and its operating limits are summarized in section 12.

Print this section from the repository root in PowerShell.

```powershell
Get-Content -Encoding UTF8 FINANCIAL_ENGINE_PHASE_0.md | Select-Object -Skip ((rg -n '^## 11\. Phase 1 execution map' FINANCIAL_ENGINE_PHASE_0.md).Split(':')[0] - 1)
```

### Scope and changes since Phase 0

- **API.** `GET /api/v1/stocks/:ticker/analysis?years=5&basis=CONSOLIDATED` returns the existing success envelope. Only `years` and `basis` select the analysis. `years` accepts integers 1–10 and defaults to 2. `basis` accepts `CONSOLIDATED` or `STANDALONE` and defaults to `CONSOLIDATED`. Percent results use decimal strings with unit `PERCENT`, so `"54.92"` means 54.92%.
- **Calculations.** Move basic and diluted EPS growth into Phase 1 as distinct variants. Use earnings and equity attributable to ordinary shareholders for `roe`. Limit CAGR to revenue. Return a signed percentage and `PROFIT_TO_LOSS` for a positive earnings base turning negative. Return `UNAVAILABLE` for a zero earnings base and for a loss-to-profit change. A loss-to-profit result carries `TURNAROUND` and the original operands. A negative base with no turnaround yields `INVALID` for the ordinary percentage. Apply the same rules to EPS. Use reported gross profit as required by the new prompt. Derive EBITDA only when all compatible components are available.
- **Storage.** Add `analysis.repository.ts` and one additive `AnalysisSnapshot` table. Phase 0 proposed on-demand results, total-basis ROE, Phase 3 EPS growth, inputs selected by an explicit year and scope, and fractional rates. The new requirements give the reusable snapshot a concrete purpose and change these result contracts. Source documents and normalized facts remain in their owning modules.
- **Existing interfaces.** `Catalogue.getProfile(ticker)` resolves the stable issuer ID and owns discovery on a catalogue miss. `Financials.get(ticker, query)` returns a paginated public projection and can import on a miss. Source discovery can also import on a miss. Add a bounded, PostgreSQL-only Financials method for Analysis to read data, without changing either existing route. The forecast and valuation placeholders already exist.
- **Available inputs.** The database schema supports revenue, broadly mapped net income, total assets, total liabilities, and operating cash flow. Ordinary earnings/equity, basic/diluted EPS, gross profit, operating EBIT and compatible D&A or EBITDA are absent as stored concepts. A row's broad net-income code alone cannot prove total or ordinary attribution. Existing financial records can support selected calculations when dates, currency/units, scope and accounting definition are established. Use typed fixtures for the other formulas. Adding new provider mappings or fact types would require evidence of payload definitions and is outside the minimum read change. The previously audited configured MTNN dataset had fiscal 2025 labels, no recorded period boundaries and no FY2024 observation. The prompt's example evaluates to `54.92087000563651029445` percent, but the operands have not been established as eligible stored observations.

### Alternatives and recommendation

| Approach | Caller contract and trade-off |
| --- | --- |
| Persist and replay the full HTTP data envelope | `findResponse(fingerprint): Promise<AnalysisResponse \| null>` returns a complete frozen response. Reads are simple. The database repeats operands, holds issuer display fields that can age independently and couples snapshots to routing/serialization changes. |
| Persist results and hydrate all evidence by current fact IDs | `getResult(fingerprint): Promise<StoredResults \| null>` plus `readInputs(ids)` fetches current evidence on a hit. Storage is smaller. Existing metric source links can be filled in later and document checksums can be set on an existing ID. Rehydration would allow historical response evidence to change. |
| **Recommended.** Persist calculation results and one copy of each cited operand | `findCompleted(fingerprint): Promise<CompletedSnapshot \| null>` and `saveCompleted(snapshot): Promise<CompletedSnapshot>` hide insert races and storage details. Result roles refer to a small frozen input catalog. The controller can return current issuer display metadata. An immutable row costs one copy of each cited fact's useful fields and preserves exactly what the calculation used. |

For Financials, reusing repeated `get(ticker, query)` calls would save a new method but expose cursor, page shape and provider fallback to Analysis. `readHistory(companyId, options)` hides those details and reads the annual candidates and evidence consistently. The snapshot repository owns persistence, Financials owns fact metadata and provenance, and Analysis owns which operands are comparable for each formula. No new financial-data integration is needed for that shape.

### Proposed interfaces and data

```ts
/** Select at most ten annual periods in one statement basis. */
type AnalysisOptions = { years: number; basis: 'CONSOLIDATED' | 'STANDALONE' };

/** Read local annual candidates and the preceding comparison year in one consistent view. */
readHistory(companyId: string, options: HistoryOptions): Promise<HistoryRead>

/** Resolve the issuer and return its persisted analysis, including completed partial results. */
analyseHistoricalProfitability(ticker: string, options: AnalysisOptions): Promise<HistoricalAnalysis>

/** Evaluate each requested annual formula with the qualified facts in its operand slots. */
calculateHistory(inputs: HistoricalInputs): HistoricalResults

/** Read the immutable completed evaluation matching an exact calculation identity. */
findCompleted(fingerprint: string): Promise<CompletedSnapshot | null>

/** Insert a complete evaluation or return the row that won a concurrent insert. */
saveCompleted(snapshot: NewAnalysisSnapshot): Promise<CompletedSnapshot>
```

`HistoryOptions` defines year count and statement basis. `HistoryRead` identifies the latest confirmed or label-only fiscal anchor and includes candidates plus coverage diagnostics. `HistoricalInputs` associates dates, period basis, issuer, scope, metric definitions, currency, units, decimal strings and source/verification references with operand roles. A missing slot carries a reason and required reporting window. `HistoricalResults` contains annual calculation outcomes and revenue CAGR. Each result carries calculation ID, formula identity and expression, fiscal window, `PERCENT` unit, operand references, derivation metadata when applicable, warnings and one of the three statuses. `CALCULATED` contains a decimal string. `UNAVAILABLE` and `INVALID` contain a null value and machine-readable reasons. The referenced input catalog exposes metric IDs, dates, normalized and reported values/units, currency, source version/checksum, page and page type when known, and separate origin, provider-check and verification states.

### Execution by file

#### `src/modules/financials/financial.repository.ts` and `financial.service.ts`

1. **Repository `readAnnualCandidates(companyId, options)`.** Read by stable issuer and one basis. Find the latest stored FY label and consider date-qualified annual candidates when establishing the latest supported window. Read the requested fiscal range and one additional previous period in the same consistent PostgreSQL view. Use bounded set queries, reuse the existing field projection and include linked source version metadata such as checksum. Return date-less candidates for diagnostics where useful. A missing anchor gives an empty range. If a row bound prevents complete selection, disclose incomplete coverage before a caller chooses a winner.
2. **Service `readHistory(companyId, options)`.** Expose a typed local read beside existing `get` and `refresh`. Convert stored Decimal values to exact strings and dates to explicit UTC date representations. Supply narrowly supported units and semantic definitions based on owning Financials data and defensible source metadata. An undefined meaning remains unknown. Carry the input record identity, expected money or per-share unit, provenance flags, report/stock dates and safe evidence fields. Raw passage text and provider payloads have no place in the response. Keep storage/transport errors typed and distinguish them from empty coverage.
3. **MTNN request.** Return FY2025-tagged rows and date/coverage limitations if the earlier audit still matches. A tag can anchor a diagnostic requested window, but it supplies no dates. The previous year remains a gap until dated facts support it.

The stored currency and original unit are separate. On the read path, recognize the documented currency-unit forms and check that their scale agrees with the stored base amount. Expose unknown or inconsistent units as an eligibility limitation. Use comparable data tagged with the requested scope and flag unknown scope proof where that affects the operand. A provider arithmetic check can support consistency and still leave independent verification absent.

#### `src/modules/analysis/analysis.schema.ts`

1. **`analysisQuery`.** Validate the ASCII decimal `years` query before number conversion. Enforce 1–10 and one allowed basis. Apply the documented defaults, reject arrays or ambiguous repeated values and return typed `AnalysisOptions` through the existing Zod middleware. Invalid query shape yields `VALIDATION_ERROR`.
2. **Result and snapshot declarations.** Define the result union by status, fact/derived input references, period and evidence fields, and the versioned persisted JSON shape. Use one declaration for each shared rule. With `historicalSnapshotPayload` as the storage parser, validate before reading persisted JSON into the typed service response. Date and number fields carry explicit wire formats. Decimal values and percentages remain strings.
3. **MTNN request.** `years=5&basis=CONSOLIDATED` parses to `{ years: 5, basis: 'CONSOLIDATED' }`. A value of `years=11` returns 400 before any lookup.

#### `src/modules/analysis/financial-ratios.ts`

1. **`calculateHistory(inputs)`.** Visit requested windows in chronological order. For each window call the named growth, margin and return formulas using independent operand slots. Compare each YoY value to the preceding fiscal year, including the extra comparison year where available. Preserve gaps for fiscal years with no observations. Evaluate `revenueCagr` once for the requested window endpoints. A missing requested endpoint remains an identified gap. A valid endpoint span uses elapsed fiscal years and discloses intervening missing observations.
2. **`revenueGrowth(current, previous)` and `revenueCagr(end, start)`.** Check issuer, exact definition, scope, currency, unit and comparable annual intervals. For growth require prior revenue > 0 and current revenue ≥ 0, then compute `(current − previous) ÷ previous × 100`. For CAGR require both endpoints > 0 and confirmed time elapsed > 0, then compute `((end ÷ start)^(1 ÷ elapsedYears) − 1) × 100`. A missing interval is unavailable. A proven zero or invalid denominator is invalid.
3. **`netIncomeGrowth(current, previous)` and `epsGrowth(variant, current, previous)`.** Require the same earnings attribution, period, currency, scope and EPS definition. Match `BASIC` against `BASIC` and `DILUTED` against `DILUTED`, with comparable share and corporate-action treatment. Check zero and negative earnings bases first. Emit the transition outcomes above or calculate `(current − previous) ÷ previous × 100`. Include the signed loss-transition value when the prior base is positive. Positive to zero yields −100%.
4. **`grossMargin`, `operatingMargin`, `ebitdaMargin`, and `netMargin`.** Require the selected numerator and positive revenue from the same FY, entity, scope and currency. Match total net income to the revenue definition and keep ordinary-attributable earnings separate. Accept operating profit only when it matches the chosen EBIT definition. For EBITDA prefer a compatible reported subtotal. Otherwise `deriveEbitda(ebit, depreciation, amortisation)` adds these values after checking the components are included in EBIT, share its fiscal window and are counted once. Attach all three input references to the derivation. Compute `100 × numerator ÷ revenue` independently for each margin. Signed margins are allowed with eligible inputs.
5. **`returnOnAssets(income, opening, closing)` and `returnOnEquity(ordinaryEarnings, opening, closing)`.** Check accounting concepts separately. ROA uses total net income and total assets. ROE uses ordinary earnings and ordinary equity for the same owners. Match the opening balance to the flow's start, including a proven preceding close, and the closing balance to the flow's end. Phase 1 keeps the Phase 0 requirement for positive opening and closing stocks in the ratio, with explicit diagnostics for negative or zero equity and unusable averages. Compute `100 × earnings ÷ ((opening + closing) ÷ 2)`. A missing opening stock affects only calculations that require it.
6. **Precision and results.** Use a local `Prisma.Decimal.clone({ precision: 80, rounding: ROUND_HALF_EVEN })`, which works with the installed Prisma version. Apply the Phase 0 limit of 20 decimal places only to serialized results. Use direct, reusable operand guards where they protect the same invariant. Each formula supplies its own operand roles and statuses. The module accepts typed arguments and executes without I/O.
7. **MTNN request.** Undated operands leave comparable growth and return ratios unavailable. Independent formulas each state the exact missing input. A fictional calculation fixture can supply dated revenue, ownership definitions and balances through the same interface for any eligible ticker.

#### `prisma/schema.prisma` and the additive migration

1. Add `AnalysisSnapshot` with UUID `id` and `companyId`, a Company relation, `analysisType`, unique SHA-256 `fingerprint`, `inputFingerprint`, `engineVersion`, `reportingBasis`, `inputReferences` and `result` JSON, and `createdAt`.
2. Store only completed evaluations. The presence of a row carries completion semantics. A partial calculation result can therefore be reused. An append-only record needs no update workflow or `updatedAt`. Prefer one row with an input catalog and result references over an additional normalized cache hierarchy. The Company foreign key restricts destructive deletion of referenced issuers. A company ID index supports that relation.
3. Generate an additive migration and inspect the SQL for the table, key, foreign key and indexes. Verify against an isolated, disposable PostgreSQL database with the existing migrations applied. The connected issuer database is used only for authorized read-only verification during this workflow.
4. **MTNN request.** At most one row has the fingerprint for the same selected request, input set and formula configuration. A later input change gets a separate row.

#### `src/modules/analysis/analysis.repository.ts`

1. **`findCompleted(fingerprint)`.** Query by unique fingerprint. Return null on absence. Parse the stored JSON to the typed current-version contract on a hit. A genuine storage failure propagates through existing error handling.
2. **`saveCompleted(snapshot)`.** Accept one complete evaluation with its SHA-256 key and frozen references. Insert using the existing Prisma/PostgreSQL conflict-safe pattern, then read and return the persisted row. An identical concurrent insert converges on the unique row. Surface failures unrelated to the fingerprint conflict. No state is reserved before calculation, so an interrupted request leaves no incomplete snapshot.
3. **MTNN request.** Two instances may reach calculation at the same time. The database permits both callers to return the same winning snapshot ID.

#### `src/modules/analysis/analysis.service.ts`

1. **`createAnalysisService(dependencies)` and `analyseHistoricalProfitability(ticker, options)`.** Accept Catalogue, the Financials read interface and snapshot operations as dependencies. Resolve `getProfile(ticker)`, then call `readHistory(company.id, options)` once. Build a requested range from the latest confirmed FY, with a label-only diagnostic fallback if only FY labels exist. Preserve available and missing periods. A basis with no dated or labeled facts returns a null anchor rather than assumed dates.
2. **`selectInputs(history, options)`.** Group comparable candidates by exact fiscal window or stock date, scope, currency, units and accounting definition. Select complete annual flow windows and identify opening stocks using the flow boundary. Exclude candidates with failed provider checks, material discrepancies or unsuitable unit/definition. Provider `OK` remains a provider check. Where two candidates report the same qualified observation/value, select deterministically and preserve their meaningful evidence. Where amounts conflict, follow an evidenced superseding fact only if its lineage supports the same observation. Current heuristic `restatesId` links and insertion order are insufficient on their own. Record `UNRESOLVED_VERSION` if no authoritative selection exists. Return typed operand slots and explicit rejected-candidate diagnostics when they affect the result.
3. **`fingerprintAnalysis(companyId, options, selected)`.** Serialize fixed-order tuples with sorted references and canonical decimal strings. Hash the input IDs, values, scope and dates, definition, revision, evidence identifiers/checksum/page and verification flags that affect outputs, plus material gaps. Hash the resulting `inputFingerprint` with company ID, analysis type, window, basis, engine/formula versions and calculation policy. Exclude timestamps used only for auditing, users, request IDs and unrelated rows. A late source association, revised figure or newly available year changes the fingerprint when it changes the response.
4. Call `findCompleted` before pure arithmetic. On a hit, return stored results with current issuer display information. On a miss, evaluate the formulas, assemble one reference catalog and call `saveCompleted`. Read the returned row so all callers see the winning metadata. Use the database constraint for correctness. A small in-process promise map can be added only if tests or measured contention show duplicated computation matters. A fully evaluated request may contain only available coverage and gaps. Request-wide database or provider failures produce no snapshot.
5. **MTNN request.** A stored profile bypasses Catalogue provider fallback. FY2025 labels allow a five-year diagnostic window if the existing snapshot still matches the audit. Financials supplies the record and document references plus missing period boundaries. Analysis returns those limitations and stores a compact completed evaluation. A later coherent FY2024 import changes the input fingerprint.

For date qualification, accept a dated FY flow when the inclusive interval covers a complete issuer fiscal cycle. For ordinary calendar-month fiscal years, the day after close must match the start month and day one calendar year later. When the issuer uses a weekly calendar, apply the same comparison only with supporting fiscal-calendar metadata. A label alone cannot establish an interval, and an interim or shortened annual flow cannot fill a full-year slot. For YoY, match fiscal years one apart and equivalent calendar boundaries. For CAGR, count the supported elapsed annual intervals between compatible closing dates, independently of the count of available rows. Read the opening balance at the preceding close unless an explicitly identified opening balance applies. Keep version selection conservative. A source-confirmed correction links the same issuer and observation to a particular earlier fact or version and supports selection. Otherwise, surface the ambiguity and preserve both histories.

#### `src/modules/analysis/analysis.controller.ts`, `analysis.routes.ts`, and `src/app.ts`

- **Controller `createAnalysisController(service)` and `get(req, res)`.** Read `validatedParams.ticker` and typed `validatedQuery`, await the analysis once and call `sendSuccess`. Propagate issuer and storage errors to Express. Partial calculations stay in the HTTP 200 result. For MTNN, the response includes the current company, requested and available periods, results, CAGR, evidence, warnings and snapshot metadata.
- **Router `createAnalysisRouter(service)`.** Register `GET /stocks/:ticker/analysis`, then run the existing rate limiter, `validateParams(tickerParams)`, `validateQuery(analysisQuery)` and controller in that order. For MTNN, lowercase input normalizes through Catalogue's existing validation.
- **App `createApp`.** Keep one Catalogue and Financials instance and wire the new service and router at `/api/v1` before the existing final 404/error middleware. Retain existing error conventions and provider injection. The forecast/valuation files are outside this implementation.

#### Tests and formula documentation

- **`tests/unit/analysis/financial-ratios.test.ts`.** Feed typed fictional records into the formula interface. Check percentage direction, zero bases, earnings transitions, CAGR elapsed years, both EPS variants, gross/operating/EBITDA/net margins, and positive or invalid stock averages. Check large exact values, decimal places and independent results when one figure is missing. Also check incompatible dates, currencies, basis and ownership definitions.
- **`tests/unit/analysis/analysis.service.test.ts`.** Inject Catalogue, Financials and snapshot operations. Test same fingerprint on reordered candidates, distinct fingerprints on revised inputs, evidence updates and version changes, unresolved restatement conflicts, missing periods and stable partial results. Assert cached results skip arithmetic and persistence. Cover non-calendar fiscal years and a scope different from the MTNN case.
- **`tests/integration/api/analysis.test.ts`.** Use repository Vitest/Supertest conventions and mock provider inputs. Against a disposable migrated database, seed an issuer, dated financial rows and public-safe evidence. Exercise `GET /api/v1/stocks/:ticker/analysis`, correct validation/errors, partial response, source references and no private request data in snapshots. Repeat through separate app instances, assert a single row when calls race, insert a qualified revised input and verify old and new rows both exist. Cover the provider boundary and real read seam separately from typed formula fixtures.
- **`FINANCIAL_ENGINE_PHASE_0.md`.** Add each formula's inputs, statement location, reproducible example, interpretation, guards and function/test references to this document after implementation. Update formula statuses when their tests and an independent arithmetic check support the status. Use the MTNN numbers as live evidence only after verifying stored values and comparability. Mark test fixtures as fictional.

### Implementation checkpoint and verification

The coding guide requires comments and interface declarations before bodies, a comparison of significant designs, and explicit approval after presenting the revised design. The proposed implementation follows the direct workflow above, with short function comments documenting period, units, failures and side effects. Keep validation in Zod and typed storage/Financials boundaries. Keep decimal math and financial guards in the pure formula module. After approval, start with schema and arithmetic/tests, then add the migration/repository, service/API, integration tests and formula documentation. Run Prisma generation and validation, lint, type checking, build, Vitest, and database tests against the disposable database. Confirm configured MTNN coverage with a read-only check and report live results only for eligible stored figures.

## 12. Historical analysis API

Send `GET /api/v1/stocks/:ticker/analysis?years=2&basis=CONSOLIDATED`. The default window is two fiscal years, with one preceding year read for comparison. The supported bases are `CONSOLIDATED` and `STANDALONE`. The route returns HTTP 200 for a completed evaluation with coverage gaps. Inspect `data.coverage`, `data.results`, `data.revenueCagr`, and `data.inputReferences`. A result with `unit: "PERCENT"` and `value: "25"` represents 25%. A missing or invalid result has a null value and a machine-readable explanation.

PostgreSQL supplies the stored annual facts in one repeatable-read transaction. A full fiscal-year flow can establish dates. A label-only year keeps dates null. Provider scope tags and unverified figures carry separate warnings. Conflicting amounts require a source-confirmed correction. The current financial importer records heuristic restatement links, which cannot confirm a correction. A bounded read that cannot establish completeness produces `INCOMPLETE_COVERAGE`.

The calculation rows point to their operands in `inputReferences`. Each operand can contain the source document ID, checksum, URL, and page numbering type. The `AnalysisSnapshot` migration adds one table. The database uses the fingerprint to reuse an immutable completed result, including partial results. An eligible input or cited evidence change can create a new snapshot. [Migration](prisma/migrations/20261217000000_analysis_snapshots/migration.sql)

### Formula examples

The amounts below are fictional. Money inputs use one currency and base unit. Growth compares equivalent annual periods. Margins require same-period operands and positive revenue. Return ratios require earnings and balances for the same owners and positive balances at both dates. [Calculation code](src/modules/analysis/financial-ratios.ts) · [Formula tests](tests/unit/analysis/financial-ratios.test.ts)

| Result | Eligible statement inputs | Fictional example |
| --- | --- | --- |
| Revenue growth | Income statement revenue for the current and preceding fiscal years. The prior amount must be positive and current revenue must be nonnegative. | `100 × (150 − 100) / 100 = 50%` increase. |
| Net income growth | Total net income from successive annual income statements. A zero base or turnaround leaves the percentage unavailable. A negative base that remains nonpositive is invalid. | `100 × (−5 − 10) / 10 = −150%`, with `PROFIT_TO_LOSS`. |
| Basic and diluted EPS growth | Each reported EPS variant from the income statement or EPS note, with a consistent currency-per-share and corporate-action basis. Uses the net income growth sign rules. | Basic EPS from `−2` to `1` returns `TURNAROUND`. Diluted EPS from `1` to `0` returns `−100%`. |
| Gross margin | Reported gross profit and revenue from the income statement. | `100 × 80 / 200 = 40%` of revenue. |
| Operating margin | Operating earnings that match the operating EBIT definition, and revenue. | `100 × 40 / 200 = 20%` of revenue. |
| EBITDA margin | Compatible reported EBITDA, or operating EBIT plus the separately identified depreciation and amortisation included in it. | `100 × (40 + 10 + 5) / 200 = 27.5%` of revenue. |
| Net margin | Total net income and revenue from the income statement. | `100 × (−20) / 200 = −10%` of revenue. |
| Return on assets | Total net income and the opening and closing total assets from the balance sheet. | `100 × 20 / ((100 + 300) / 2) = 10%` of average assets. |
| Return on equity | Earnings attributable to ordinary shareholders and their opening and closing ordinary equity. | `100 × 12 / ((50 + 70) / 2) = 20%` of average ordinary equity. |
| Revenue CAGR | Positive revenue from the first and last requested years and confirmed elapsed fiscal years. Missing intervening observations are disclosed. | `100 × ((121 / 100)^(1 / 2) − 1) = 10%` annualized growth. |

The current database schema can supply revenue, total assets, and net income candidates. Broad net income requires a source row that establishes total attribution before it can be used. EPS, gross profit, operating EBIT, EBITDA components, and ordinary earnings and equity are exercised with typed fictional inputs. They appear as unavailable until Financials can supply those defined facts. [Financials history read](src/modules/financials/financial.service.ts) · [API tests](tests/integration/api/analysis.test.ts)
