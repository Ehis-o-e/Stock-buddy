# TickerNG historical financial data audit

**Snapshot taken 27 December 2026.** TickerNG is viable as a source of filing references and candidate financial observations. Four of the five issuers have rows dated across FY2020–FY2025. SEPLAT has no extracted financials in either scope even though TickerNG lists its audited filings. Before Stock Buddy publishes a calculation, it needs to establish the reporting period, accounting definition and filing version of each input.

For the active list of **40 core formulas**, 13 have a complete candidate path for at least one company in the coverage matrix. A targeted check of DANGCEM's audited PDFs raised the count to **16** across the sample. Change in Operating NWC is a possible seventeenth, pending a consistent operating-balance definition.

## 1. Retrieval and scope

The audit reused [the TickerNG client](../src/integrations/tickerng/tickerng.client.ts) with the configured credentials and requested its financials endpoint once per issuer and scope.

```http
GET /api/v1/companies/{ticker}/financials?statement=all&scope={group|company}&includeUnverified=true
```

The client made ten sequential requests without a period filter and one follow-up request to `/api/v1/companies/SEPLAT/filings`. All returned HTTP 200. The financial response row counts matched `totalItems` in each envelope. The capture received 43,836,461 decoded bytes in total, up to 8,379,223 bytes per response. Individual requests took 0.46–2.94 seconds in this run. The responses shared `dataVersion: "2026-10"` and their `asOf` dates ran from October 27 to 30. The latest coverage finding is limited to that provider snapshot. The requests produced no observed rate-limit headers or HTTP 429. The published terms describe plan-specific quotas, so this sample does not establish available quota or sustained throughput. [TickerNG API documentation](https://www.tickerng.com/developers) · [TickerNG terms](https://www.tickerng.com/terms)

Original decoded JSON bytes were saved before parsing and checked against SHA-256 values in the [capture manifest](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/manifest.json). Audit scripts used the current provider schema and dictionary as reference points and replayed the normalizer in memory. The application, database and calculation definitions were left untouched. The capture is private and temporary. The public terms cover research use, attribution, status preservation and limits on wholesale resale. Permanent commercial retention and public display rights still need confirmation for the configured plan. **Data: TickerNG and the cited issuer filings.** [TickerNG terms](https://www.tickerng.com/terms)

## 2. Historical coverage

An observed year means at least one statement row with a readable financial observation year. A filing year describes the cited document and can differ from the observation year. Counts include interim observations in 2026. The completed-year audit window is FY2020–FY2025, with FY2020 as the baseline for five YoY comparisons.

| Ticker | Industry | First observed | Latest observed | Distinct observed years | Missing years within span | Target years with any observation, group / company | Raw rows, group / company | Interim and scope |
| --- | --- | ---: | ---: | ---: | --- | --- | ---: | --- |
| GTCO | Banking | 2020 | 2026 | 7 | None in either scope | 6 / 6 | 3,888 / 1,606 | Both scopes. Q1–Q3 filing tags in the history. Group FY2020 annual comparative recoverable. Company FY2020 observations lack eligible annual context. |
| ZENITHBANK | Banking | 2013 | 2026 | 14 | None in either scope | 6 / 6 | 11,229 / 10,461 | Both scopes. Q1–Q3 and interim-tagged filings. |
| DANGCEM | Manufacturing | 2011 | 2026 | 16 | None in either scope | 6 / 6 | 11,058 / 9,680 | Both scopes. Q1–Q3, interim and Q4 tags. An audited annual filing is tagged Q4. |
| MTNN | Telecommunications | 2017 | 2026 | 10 | None in either scope | 6 / 6 | 5,839 / 5,779 | Both scopes. Q1–Q3 and interim-tagged filings. |
| SEPLAT | Oil and gas | — | — | 0 | FY2020–FY2025 extracts absent | 0 / 0 | 0 / 0 | Both scopes return `available: false` and `status: "no_fundamentals"`. The filing index contains 49 references, including audited annual filings for every target year. |

In the extract, every row with data carries the requested `scope`. Where the cited row text exposed both group and company columns in a machine-readable form, a value comparison found no row matching only the opposite scope. This spot check cannot establish that every provider tag is correct. The separation matters. The GTCO FY2025 cash flow statement reports group operating cash flow of ₦2,728,043,783 thousand and a standalone outflow of ₦220,046,049 thousand on the same page. [GTCO FY2025 report, cash flows](https://gtco-plc.files.svdcdn.com/production/annual-reports/2025-annual-report/GTCO-2025-Annual-Report_2026-04-30-093114_eecj.pdf?dm=1777541474#page=133)

### Annual statement rows by observation year

Read each cell in **income, balance sheet, cash flow** order. **A** means at least one row has sufficient annual period context under the audit calendar rules. **C** means only an annual candidate, with a period still requiring a filing check. **–** means no annual candidate under these rules. This is statement presence, independent of how many usable line items the statement contains.

| Company and scope | FY2020 | FY2021 | FY2022 | FY2023 | FY2024 | FY2025 |
| --- | --- | --- | --- | --- | --- | --- |
| GTCO group | CAC | CAC | CAC | CAC | CAC | CAC |
| GTCO company | --- | CAC | CAC | CAC | CAC | CAC |
| ZENITHBANK group and company | CAC | AAC | AAC | AAC | AAC | AAC |
| DANGCEM group | AAA | A-A | AAA | AAA | AAA | A-A |
| DANGCEM company | AAA | A-A | AAA | AAA | A-A | A-A |
| MTNN group and company | CAC | CAC | CAC | CAC | CAC | CAC |
| SEPLAT group and company | --- | --- | --- | --- | --- | --- |

The next table counts rows from filings that TickerNG explicitly tags `annual` in that **document year**. **I/B/C** denote income, balance and cash flow. A comparative from a different filing can fill a gap in the observation-year table. DANGCEM FY2024 is absent in this table because the provider tagged the audited annual filing `q4`. Its extract has income and cash flow rows. Some DANGCEM audited source filings publish balance sheets whose rows do not appear in the extract for that document. [DANGCEM FY2025 financial position](https://cement.dangote.com/wp-content/uploads/2026/03/Dangote-Cement-PLc-Result-Presentation-2025.pdf#page=12)

| Company, both scopes | FY2020 | FY2021 | FY2022 | FY2023 | FY2024 | FY2025 |
| --- | --- | --- | --- | --- | --- | --- |
| GTCO | --- | IBC | IBC | IBC | IBC | IBC |
| ZENITHBANK | IBC | IBC | IBC | IBC | IBC | IBC |
| DANGCEM | IBC | I-C | I-C | --C | --- | I-C |
| MTNN | IBC | IBC | IBC | IBC | IBC | IBC |
| SEPLAT | --- | --- | --- | --- | --- | --- |

### Interim statement rows by observation year

Statement order remains income, balance, cash flow. **I** means an identifiable interim period or dated interim snapshot. **C** means interim candidate. **–** means no interim candidate under these rules. A full-year date in a quarterly filing can be an annual comparative. The [filing-year matrix](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/filing-coverage.csv) includes the exact provider Q1–Q4, interim and other tags, and the [observation-year matrix](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/year-coverage.csv) covers all observed years with counts and flags.

| Company, both scopes | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | Interim 2026 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| GTCO | C-C | CCC | CCC | CCC | CCC | CCC | CCC |
| ZENITHBANK | IIC | IIC | IIC | III | III | III | CIC |
| DANGCEM | III | III | I-I | III | III | III | C-C |
| MTNN | CIC | III | III | III | III | III | CIC |
| SEPLAT | --- | --- | --- | --- | --- | --- | --- |

## 3. Reporting period and fiscal calendar

The raw items supply `period`, `statement`, `scope` and filing metadata such as `source.kind` and `source.fiscalYear`. None supplied populated structured observation-level fiscal year, period type, start, end, duration in months or cumulative fields. **30,705** rows had an interpretable observation year different from their document year. Comparative columns can explain this, as confirmed in three FY2020 examples below. **5,088** rows lacked a defensible observation year under the audit rules.

The [period label inventory](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/period-labels.csv) contains all **650 distinct literal labels**, with ticker, scope, statement, source context, candidate dates, reason and raw row references. The [format inventory](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/period-formats.csv) groups rows into **69 format, context and classification combinations** and preserves literal examples with pointers. Classification applies to the row and its context. It can change for the same label in a different statement, company or year.

| Class | Rows | What the evidence supports |
| --- | ---: | --- |
| Resolvable | 6,577 | Exact balance-sheet observation date in the API. Start, duration and cumulative status do not apply to a snapshot. Fiscal quarter and annual designation still depend on applicable calendar context. |
| Inferable | 18,982 | A date or duration can be assigned under a verified fiscal calendar and compatible statement and filing context. This includes disambiguating some two-digit years using the cited document year. |
| Unresolvable | 33,981 | A start, end, duration, exact fiscal context or even the year is absent or ambiguous at the row level. The cited filing may resolve it. |

| Actual API label | Scope and statement evidence | Classification and reason |
| --- | --- | --- |
| `30 September 2026` | ZENITHBANK group balance, item 113 | **Resolvable** as a snapshot at the explicit date. The sample calendar audit does not assign an independently verified 2026 fiscal window. |
| `31-Mar-22` | ZENITHBANK group balance, item 4816 | **Inferable**. The citation establishes the century and the balance sheet supplies point-in-time context. |
| `Dec-2025` | GTCO group balance, item 582 | **Inferable** as December 31 with annual filing context and a verified December year-end. The same label on income item 649 lacks duration on its own. |
| `2025` | MTNN group balance, item 654 | **Inferable** as a year-end snapshot in an annual filing. On the flow rows, such as revenue item 645, the year alone leaves duration to the original heading. |
| `Year ended 31/12/2025` | DANGCEM group income, item 570 | **Inferable** as Jan 1–Dec 31 after the calendar check. The existing application's basic parser does not resolve the slash-delimited date. |
| `3 months ended 30/09/2025` and `9 months ended 30/09/2025` | DANGCEM group income, items 2 and 3 | **Inferable** as Jul 1–Sep 30 standalone Q3 and Jan 1–Sep 30 cumulative to Q3, respectively. When a three-month flow ends at Q1, its interval also equals year-to-date. |
| `12 Months 31 December 2025` | ZENITHBANK group income, item 3 | **Inferable** as a full FY2025 flow. The same full end date without a duration on cash flow item 199 is **Unresolvable** from that row alone. |
| `3 months ended`, `Months 12`, `Year ended`, `col 1` | DANGCEM group items 0 and 3155, ZENITHBANK group items 4754 and 10934 | **Unresolvable**. The header fragment or placeholder lacks some or all of the observation date. |
| `30 September 30 2025`, `3 Months 9 30-Sep-19`, `For the nine 30 Sept 2019 N'000` | ZENITHBANK group items 1301 and 7146, MTNN group item 5361 | **Unresolvable** under the audit rule. Conflicting or truncated tokens need the exact filing column. Earlier fiscal calendars were outside the verification window. |
| `months period 30 Sept 2020` and `period 30 Sept 2020` | MTNN group income, items 4096 and 4101 | **Unresolvable** from the API labels. The cited page confirms ₦102,475m is the three-month amount and ₦307,011m is the nine-month amount. Both raw checks are `ok`. [MTNN Q3 2021 filing, comparative columns](https://doclib.ngxgroup.com/Financial_NewsDocs/34415_MTN_NIGERIA_COMMUNICATIONS_PLC%20_QUARTER_3_%20_FINANCIAL_.pdf#page=4) |

The issuer filings establish January–December boundary anchors for FY2020 and FY2025 in this sample. The audit used continuity between those anchors as a stated condition when interpreting compatible FY2020–FY2025 headers. The original files remain the authority for individual spans, revisions and issuer changes. GTCO's FY2020 group amounts are presented as a pooled comparative following the 2021 reorganisation. Its separate company history needs a distinct comparability decision. The audit did not extend the calendar to earlier observations or treat a duration on a damaged header as a complete period. [GTCO FY2021 report](https://gtco-plc.files.svdcdn.com/production/annual-reports/2021-annual-report/2021-ANNUAL-REPORT.pdf#page=93) · [Zenith FY2020 statements](https://www.zenithbank.com/media/3312/annual-report2020.pdf#page=86) · [Dangote FY2020 statements](https://cement.dangote.com/wp-content/uploads/2021/05/Dangote-Cement-PlcAnnual-Report-and-Accounts-2020_interactive.pdf#page=164) · [MTNN FY2020 statements](https://doclib.ngxgroup.com/Financial_NewsDocs/32500_MTN_NIGERIA_COMMUNICATIONS_PLC%20_AUDITED_FINANCIAL_STAT.pdf#page=22) · [SEPLAT FY2020 statements](https://doclib.ngxgroup.com/Financial_NewsDocs/32503_SEPLAT_PETROLEUM_DEVELOPMENT_COMPANY_PLC%20_AUDITED_FINA.pdf#page=34) · [SEPLAT FY2025 statements](https://seplatenergy.com/media/2mifu5ei/seplat-2025-integrated-report-260420-compressed.pdf#page=170)

## 4. Line items and processing issues

The [line item inventory](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/line-items.csv) records every observed provider key and printed label by ticker, scope and statement, with units, years, sign counts, existing dictionary candidates and a raw JSON pointer. Item numbers below are zero-based indices in the named scope's file.

| Issue | Observed evidence | Effect |
| --- | --- | --- |
| Same concept, different labels or machine keys | GTCO group item 681 `Profit for the year`, ZENITHBANK group 912 `Profit for the year after tax`, MTNN group 627 `Profit/(loss) for the year`. Zenith FY2025 group item 1048 has operating cash flow of ₦2,479,282m under `unclassified`, while MTNN group 755 uses `operating_cash_flow`. | Match the statement and printed accounting concept alongside the key. The Zenith cash flow filing identifies the subtotal independently. [Zenith 2025 cash flows](https://www.rns-pdf.londonstockexchange.com/rns/5137Z_1-2026-4-7.pdf#page=114) |
| Same key, different concepts | ZENITHBANK group item 10812 labels `revenue` as `Gross earnings`. DANGCEM group 570 uses `revenue` for cement sales revenue. GTCO group 649 and 651 both use `interest_income` for different interest-income components. Zenith group 84 uses `income_tax` for an FVOCI tax item. | A raw key alone cannot choose the comparable top line, identify a subtotal or distinguish income-statement tax from OCI tax. |
| Industry-specific inputs and unit scales | FY2025 group net interest income is `1260586840 N'000` at GTCO item 655 and `2639532 N'm` at Zenith item 886. DANGCEM group 570 reports `4306704 N'm` of revenue. MTNN's filing and API include lease, right-of-use and related cash-flow lines. | A comparable bank measure can have different units. Operating company metrics and bank measures need distinct accounting definitions. [MTNN FY2025 cash flows](https://doclib.ngxgroup.com/Financial_NewsDocs/MTN_Nigeria_-_2025_AFS.pdf#page=70) |
| Signs and scope | GTCO group item 159 quotes ₦964,610,567 thousand as a positive group operating cash flow. Its source row also includes the prior-year company's negative ₦5,123,514 thousand in parentheses. The importer returned `SIGN_UNCONFIRMED` on item 159. | Compare the signed cell belonging to the selected scope and period. A parenthesis in an adjacent cell or a label containing both “used in” and “generated from” cannot establish the selected sign. |
| Same value in multiple places | DANGCEM group items 598 and 606 repeat FY2025 PAT of ₦1,014,921m on different pages. Zenith group 1096 and 1100 are exact duplicate rows for a net change in cash of −₦1,944,141m. | Repeated presentation across pages has provenance value. Exact duplicates and multiple presentations both require an observation-level selection rule before calculations. |
| Similar amounts with different attribution | DANGCEM's FY2025 group PAT is ₦1,014,921m and profit attributable to owners is ₦1,002,847m. MTNN group 627 and 638 show total and owners' amounts that happen to agree in FY2025. | Total PAT and ordinary-owner earnings are distinct inputs even where values coincide. [DANGCEM FY2025 income statement](https://cement.dangote.com/wp-content/uploads/2026/03/Dangote-Cement-Plc-Full-Year-2025-Accounts.pdf#page=21) · [MTNN FY2025 income statement](https://doclib.ngxgroup.com/Financial_NewsDocs/MTN_Nigeria_-_2025_AFS.pdf#page=64) |
| Units and EPS basis | Across the sample, 46,527 rows use `N'm`, 11,258 use `N'000`, 720 use `N/share` and 1,035 use unresolved `N?`. Zenith group item 8530 has a confirmed kobo-versus-naira unit mismatch. Some MTNN historical values also appear with `N?`, including group 5713. | Missing or contradictory scale requires source evidence. Use the reported per-share amount separately from any weighted-average ordinary share denominator. |
| Missing extracts | SEPLAT has no items. DANGCEM group and company lack FY2025 balance rows tied to the audited source even though the issuer published a balance sheet. Weighted-average ordinary and dated closing share counts have no eligible extract series in the tested data. | The gaps block a full history for ROA, EPS reconstruction, per-share book value and other dependent formulas. Issuer notes can provide share evidence for a particular year. [DANGCEM financial position](https://cement.dangote.com/wp-content/uploads/2026/03/Dangote-Cement-PLc-Result-Presentation-2025.pdf#page=12) · [Zenith FY2025 EPS note](https://www.digital.zenithbank.com/pdfs/annualreport2025.pdf#page=271) |

### What is causing the processing issues

| Stage | Observed result |
| --- | --- |
| Provider transport | All ten financial requests returned valid envelopes. No timeout, 16 MiB byte-cap rejection or 20,000-row envelope limit was hit. The largest response was about 8.38 MB. All scopes together transfer about 43.84 MB for these five companies, before statement processing. |
| Provider extraction | Missing fields, truncated column headers, overbroad keys, versions, scale conflicts and missing issuer or statement pulls are present in the saved raw bodies. Raw status counts are 40,729 `ok`, 18,605 `unchecked`, 141 `fail` and 65 `restated`. |
| Stock Buddy row validation | 10 DANGCEM rows fail the 500-character limit on `source.rowText`. Example `raw/DANGCEM-group.json#/items/7612`. The citation schema also drops `source.kind`, `source.fiscalYear`, `source.filingId` and `source.title` from parsed row data. Raw evidence for those fields is still in the capture. |
| Stock Buddy batch processing, without filing reviews | Of 59,540 rows, **14,910** yielded drafts (25.0%), **42,401** were ignored as unknown labels and **2,229** were withheld. All successful drafts retained page and URL. Every draft received `PERIOD_DATES_MISSING`, with no confirmed annual flow in this replay. The existing filing-review path can recover selected dates when explicit evidence exists. [Existing period pilot](financial-period-pilot.md) |
| Stock Buddy public financials route | The route reads paged stored drafts and reports `annualYears` from dated coverage. It applies its own import window and does not expose the provider envelope. A short first page or an empty `annualYears` can coexist with an extensive raw history. |

Among the replay issue records, the counts were **1,730** `STATEMENT_MISMATCH`, **514** `CONFLICTING_VALUES`, **194** `LABEL_CONTEXT_MISMATCH`, **87** `SIGN_UNCONFIRMED`, **8** `INCONSISTENT_AMOUNT`, **200** `UNSUPPORTED_UNIT` and **10** `MALFORMED_ROW`, in addition to the date warnings. Issue counts can overlap on a withheld row. The replay recorded zero normalized duplicates, while the raw audit detected 32 exact duplicates. These count different populations and identities. The [issue inventory](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/processing-issues.csv) identifies each raw row and validation path, and the [run totals](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/inspection-run.json) give scope-level counts.

## 5. Calculation coverage

The active list contains [40 core formulas](../FINANCIAL_ENGINE_PHASE_0.md#calculation-requirements-matrix). Each formula counts once, including EPS Growth. The assessment reuses the December 2026 capture, two targeted sets of filing facts, and a closer look at MTNN cash CapEx and debt. It measures input readiness.

**13 of the 40 formulas had a complete candidate path for at least one company in the initial matrix.** These are formulas 1–12 and 14. The follow-up below checks formulas 13, 15, 16 and 26 against original PDFs. The other 23 require dated market inputs, explicit assumptions or upstream model outputs. The raw snapshot alone supplied no formula with all required evidence established directly.

### Coverage by company and scope

Recurring historical series require all FY2021–FY2025 windows, with FY2020 used for opening balances or a prior-year comparison as needed. Revenue CAGR uses FY2020 and FY2025 endpoints. EPS Growth uses a consistent reported basic EPS series for scoring. An expressly combined basic and diluted EPS value supplies that basis. Earnings and cash conversion follow the [formula specification](../FINANCIAL_ENGINE_PHASE_0.md#input-and-result-rules).

| Issuer | Scope | Applicable | Candidate from TickerNG | Candidate including checked filings | Financial inputs or formula guards unresolved | Market or model inputs needed | N/A |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| GTCO | Group | 14 | 4 | 4 | 3 | 7 | 26 |
| GTCO | Company | 14 | 0 | 0 | 7 | 7 | 26 |
| ZENITHBANK | Group | 14 | 4 | 4 | 3 | 7 | 26 |
| ZENITHBANK | Company | 14 | 3 | 3 | 4 | 7 | 26 |
| DANGCEM | Group | 40 | 10 | 11 | 6 | 23 | 0 |
| DANGCEM | Company | 40 | 10 | 10 | 7 | 23 | 0 |
| MTNN | Group | 40 | 8 | 8 | 9 | 23 | 0 |
| MTNN | Company | 40 | 8 | 8 | 9 | 23 | 0 |
| SEPLAT | Group | 40 | 0 | 1 | 16 | 23 | 0 |
| SEPLAT | Company | 40 | 0 | 0 | 17 | 23 | 0 |

### Consolidated formula matrix

**C** means the raw extract provides a path once periods and accounting definitions are confirmed. **F** means that path uses additional checked filing observations. **M** means dated market inputs, explicit assumptions or upstream model results are required. **–** means a required financial fact, comparable period or valid denominator is still missing under this audit. **N/A** means the defined operating-company or corporate FCFF measure is unsuitable for the lender model assessed.

| # | Formula | GTCO | ZENITHBANK | DANGCEM | MTNN | SEPLAT |
| ---: | --- | --- | --- | --- | --- | --- |
| 1 | Revenue Growth | – | – | C | C | – |
| 2 | Net Income Growth | C | C | C | – | – |
| 3 | EPS Growth | C | C | C | – | – |
| 4 | Revenue CAGR | – | – | C | C | F |
| 5 | Gross Profit Margin | N/A | N/A | C | – | – |
| 6 | Operating Profit Margin | N/A | N/A | C | C | – |
| 7 | Net Profit Margin | – | – | C | C | – |
| 8 | ROE | C | C | – | – | – |
| 9 | ROA | C | C | F | C | – |
| 10 | OCF to Net Income | N/A | N/A | C | – | – |
| 11 | Simplified Free Cash Flow | N/A | N/A | C | C | – |
| 12 | Free Cash Flow Margin | N/A | N/A | C | C | – |
| 13 | Debt-to-Equity | N/A | N/A | – | – | – |
| 14 | Net Debt | N/A | N/A | – | C | – |
| 15 | Current Ratio | N/A | N/A | – | – | – |
| 16 | Interest Coverage | N/A | N/A | – | – | – |
| 17 | P/E | M | M | M | M | M |
| 18 | P/B | M | M | M | M | M |
| 19 | EV/EBITDA | N/A | N/A | M | M | M |
| 20 | Dividend Yield | M | M | M | M | M |
| 21 | Forecast Revenue | M | M | M | M | M |
| 22 | Forecast EBIT | N/A | N/A | M | M | M |
| 23 | NOPAT | N/A | N/A | M | M | M |
| 24 | Forecast D&A | N/A | N/A | M | M | M |
| 25 | Forecast CapEx | N/A | N/A | M | M | M |
| 26 | Change in Operating NWC | N/A | N/A | – | – | – |
| 27 | FCFF | N/A | N/A | M | M | M |
| 28 | Cost of Equity | M | M | M | M | M |
| 29 | After-Tax Cost of Debt | M | M | M | M | M |
| 30 | WACC | N/A | N/A | M | M | M |
| 31 | Discount Factor | N/A | N/A | M | M | M |
| 32 | Present Value of FCFF | N/A | N/A | M | M | M |
| 33 | Terminal Value | N/A | N/A | M | M | M |
| 34 | Present Value of Terminal Value | N/A | N/A | M | M | M |
| 35 | Intrinsic Enterprise Value | N/A | N/A | M | M | M |
| 36 | Intrinsic Value Per Share | N/A | N/A | M | M | M |
| 37 | Margin of Safety | M | M | M | M | M |
| 38 | Bear Case Valuation | N/A | N/A | M | M | M |
| 39 | Base Case Valuation | N/A | N/A | M | M | M |
| 40 | Bull Case Valuation | N/A | N/A | M | M | M |

### Evidence that affects the count

- **GTCO and ZENITHBANK.** Net income growth, EPS Growth, ordinary ROE and ROA have group candidates. For GTCO, group item 683 gives FY2025 owner profit and items 642 and 641 give opening and closing parent equity. For ZENITHBANK, items 930, 991 and 990 supply the corresponding figures. Ordinary-share attribution and the basis of the FY2020 opening observation still need to match. Zenith group item 938, keyed `eps_basic`, expressly covers both basic and diluted EPS.
- **DANGCEM.** Ten formulas have a path from TickerNG. Audited FY2021 and FY2025 closing assets of ₦2,392,019 million and ₦6,040,727 million fill the only recorded operand gaps for all five annual ROA windows, making ROA the eleventh candidate. [FY2021 filing](https://cement.dangote.com/wp-content/uploads/2022/05/Dangote_Cement_Plc_Annual_Report_2021.pdf#page=24) · [FY2025 filing](https://cement.dangote.com/wp-content/uploads/2026/03/Dangote-Cement-Plc-Full-Year-2025-Accounts.pdf#page=49)
- **MTNN.** Cash purchases of PP&E and intangible assets appear under `Acquisition` and `Purchase` labels in different years. Both lines can be matched to the annual cash flow statement for Simplified FCF and FCF Margin. In FY2025, group items 746 and 737 provide the two outflows and item 755 supplies operating cash flow. Net Debt has two borrowing and two lease amounts plus cash for every required year, subject to checking the maturity buckets and debt scope. FY2025 group items 670, 724, 665, 705 and 685 illustrate the operands. Negative earnings and EPS baselines still limit percentage growth. [FY2025 balance sheet](https://doclib.ngxgroup.com/Financial_NewsDocs/MTN_Nigeria_-_2025_AFS.pdf#page=66) · [FY2025 cash flow statement](https://doclib.ngxgroup.com/Financial_NewsDocs/MTN_Nigeria_-_2025_AFS.pdf#page=70)
- **SEPLAT.** TickerNG supplies zero statement rows. The checked consolidated revenue endpoints are USD 530,467 thousand in FY2020 and USD 2,725,859 thousand in FY2025. These support an as-reported Revenue CAGR over five intervals. The group added MPNU in December 2024, so the result reflects the change in group composition. The other annual series need targeted filing extraction. [FY2020 financial summary](https://doclib.ngxgroup.com/Financial_NewsDocs/32503_SEPLAT_PETROLEUM_DEVELOPMENT_COMPANY_PLC%20_AUDITED_FINA.pdf#page=139) · [FY2025 income statement](https://seplatenergy.com/media/2mifu5ei/seplat-2025-integrated-report-260420-compressed.pdf#page=170) · [Acquisition note](https://www.seplatenergy.com/media/yaqfxjtp/seplat-2024-integrated-annual-report-10042025_final.pdf#page=214)

The [40-formula coverage file](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/core-formula-coverage.csv) covers both scopes. The [per-window evidence](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/core-formula-windows.csv) records operand requirements and raw or filing references. The [summary](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/core-formula-summary.json) records source facts and counts. A targeted review of additional financial statement and note inputs can change the counts.

### Targeted PDF follow-up

The issuer's FY2021, FY2023 and FY2025 audited statements provide annual and comparative columns that span FY2020–FY2025. Checking those columns adds three distinct calculation paths across the sample. The results below supplement the capture matrix. [FY2021 audited statements](https://cement.dangote.com/wp-content/uploads/2022/03/Dangote-Cement-FY-2021-Accounts.pdf#page=21) · [FY2023 audited statements](https://cement.dangote.com/wp-content/uploads/2024/03/Dangote-Cement-FY2023-Accounts.pdf#page=25) · [FY2025 audited statements](https://cement.dangote.com/wp-content/uploads/2026/03/Dangote-Cement-Plc-Full-Year-2025-Accounts.pdf#page=26)

| Formula | What the DANGCEM consolidated PDFs supply for FY2021–FY2025 |
| --- | --- |
| 13 Debt-to-Equity | The balance sheets provide total equity and separate lease liabilities. Note 26 gives total loans and borrowings, separates interest payable and identifies the overdraft component. Use the selected debt convention consistently. |
| 15 Current Ratio | The balance sheets provide total current assets and total current liabilities for all five year-ends. FY2025 gives ₦1,971,957 million and ₦2,603,694 million, respectively, or about 0.76 times. |
| 16 Interest Coverage | The audited income statements provide operating profit. Note 10.2 identifies expensed interest separately from capitalised amounts, exchange losses and other finance costs. Check the treatment of lease interest before combining any note subtotals. |
| 26 Change in Operating NWC | Inventory, net trade receivables and trade payables are disclosed at every required opening and closing date. The notes also identify customer advances, prepayments, accruals and other items. Decide which operating balances belong in the measure and apply that definition to every year. |

This raises the number of distinct formulas with a candidate path to **16 of 40**. Formula 26 can bring the total to **17** once its operating-balance definition is set and applied to the disclosed components.

## 6. Independent accuracy and integrity checks

The sample compares raw amounts, scope, dates and unit scale with issuer or exchange financial reports. Where the exact provider-cited URL was inaccessible, the table links an official issuer or regulatory copy. Page numbers in those copies may differ. Issuer reports supplied verification evidence only.

| Group observation | Raw extract pointer | Result |
| --- | --- | --- |
| GTCO FY2020 PAT | `raw/GTCO-group.json#/items/3409` | ₦201,439,940 thousand agrees with the FY2021 audited comparative for Dec 2020. The group reorganisation and comparative presentation are documented. [FY2021 audited comparative](https://doclib.ngxgroup.com/Financial_NewsDocs/35229_GUARANTY_TRUST_HOLDING_COMPANY_PLC%20_AUDITED_FINANCIAL_.pdf#page=70) |
| GTCO FY2025 assets and operating cash flow | `raw/GTCO-group.json#/items/607` and `/745` | ₦17,761,152,255 thousand at year-end and ₦2,728,043,783 thousand for the year agree with the issuer figures. [Financial position](https://gtco-plc.files.svdcdn.com/production/annual-reports/2025-annual-report/GTCO-2025-Annual-Report_2026-04-30-093114_eecj.pdf?dm=1777541474#page=327) · [Cash flows](https://gtco-plc.files.svdcdn.com/production/annual-reports/2025-annual-report/GTCO-2025-Annual-Report_2026-04-30-093114_eecj.pdf?dm=1777541474#page=133) |
| ZENITHBANK FY2025 PAT, assets and operating cash flow | `raw/ZENITHBANK-group.json#/items/912`, `/964` and `/1048` | ₦1,040,546m PAT, ₦31,458,051m closing assets and ₦2,479,282m operating cash flow agree. The last figure came through under `unclassified` and `unchecked`. [Income statement](https://www.rns-pdf.londonstockexchange.com/rns/5137Z_1-2026-4-7.pdf#page=110) · [Balance sheet](https://www.rns-pdf.londonstockexchange.com/rns/5137Z_1-2026-4-7.pdf#page=111) · [Cash flows](https://www.rns-pdf.londonstockexchange.com/rns/5137Z_1-2026-4-7.pdf#page=114) |
| DANGCEM FY2020 revenue and PAT | `raw/DANGCEM-group.json#/items/4020` and `/4046` | ₦1,034,196m and ₦276,068m agree with the FY2021 audited comparatives and contemporaneous FY2020 statement. [FY2021 comparative](https://doclib.ngxgroup.com/Financial_NewsDocs/35184_DANGOTE_CEMENT_PLC%20_AUDITED_FINANCIAL_STATEMENT_FOR_20.pdf#page=16) · [FY2020 report](https://cement.dangote.com/wp-content/uploads/2021/05/Dangote-Cement-PlcAnnual-Report-and-Accounts-2020_interactive.pdf#page=161) |
| DANGCEM FY2025 revenue, PAT and operating cash flow | `raw/DANGCEM-group.json#/items/570`, `/598` and `/654` | ₦4,306,704m, ₦1,014,921m and ₦1,710,762m agree with the issuer annual statements. [Income statement](https://cement.dangote.com/wp-content/uploads/2026/03/Dangote-Cement-Plc-Full-Year-2025-Accounts.pdf#page=21) · [Cash flows](https://cement.dangote.com/wp-content/uploads/2026/03/Dangote-Cement-Plc-Full-Year-2025-Accounts.pdf#page=26) |
| MTNN FY2020 revenue and PAT | `raw/MTNN-group.json#/items/3963` and `/3965` | ₦1,346,390m and ₦205,214m agree with the cited FY2021 comparative and FY2020 statements. [FY2021 comparative](https://doclib.ngxgroup.com/Financial_NewsDocs/34946_MTN_NIGERIA_COMMUNICATIONS_PLC%20_AUDITED_FINANCIAL_STAT.pdf#page=17) · [FY2020 statements](https://doclib.ngxgroup.com/Financial_NewsDocs/32500_MTN_NIGERIA_COMMUNICATIONS_PLC%20_AUDITED_FINANCIAL_STAT.pdf#page=19) |
| MTNN FY2025 revenue, PAT, assets and operating cash flow | `raw/MTNN-group.json#/items/645`, `/627`, `/700` and `/755` | ₦5,202,957m revenue, ₦1,112,846m PAT, ₦5,403,489m closing assets and ₦2,211,923m operating cash flow agree with the filing. [Income statement](https://doclib.ngxgroup.com/Financial_NewsDocs/MTN_Nigeria_-_2025_AFS.pdf#page=64) · [Balance sheet](https://doclib.ngxgroup.com/Financial_NewsDocs/MTN_Nigeria_-_2025_AFS.pdf#page=66) · [Cash flows](https://doclib.ngxgroup.com/Financial_NewsDocs/MTN_Nigeria_-_2025_AFS.pdf#page=70) |

### Confirmed findings

- **Wrong unit declaration.** `raw/ZENITHBANK-group.json#/items/8530` has value `566`, unit `N/share`, normalized `naira: 5.66` and status `ok`. The filing prints **566 kobo**. The normalized field agrees with the filing. Scaling the raw value as the stated unit would overstate EPS 100-fold. [Zenith FY2017 issuer filing](https://doclib.ngxgroup.com/Financial_NewsDocs/21168_ZENITH_BANK_PLC_FINANCIAL_STATEMENTS_MARCH_2018.pdf#page=29)
- **Reporting duration lost in extraction.** MTNN group items 4096 and 4101 point to the same comparative end date and an original page that discloses two different durations. The values are correct when tied to the right columns. The API labels cannot identify those durations by themselves. [MTNN Q3 2021 filing](https://doclib.ngxgroup.com/Financial_NewsDocs/34415_MTN_NIGERIA_COMMUNICATIONS_PLC%20_QUARTER_3_%20_FINANCIAL_.pdf#page=4)
- **Actual issuer restatement.** MTNN FY2022 group PAT is ₦358,877m in group item 2976 and ₦348,727m in group item 2208. The latter is the FY2023 report's restated comparative after revising treatment of USD-indexed leases. Both raw amounts can represent valid editions of the same observation. The revised row can carry `checks: "ok"`, so review must use version evidence as well as status. [Audited FY2023 statements](https://doclib.ngxgroup.com/Financial_NewsDocs/40416_MTN_NIGERIA_COMMUNICATIONS_PLC-_QUARTER_5_-_FINANCIAL_STATEMENT_FOR_2023_FINANCIAL_STATEMENTS_MARCH_2024.pdf#page=23) · [Issuer restatement explanation](https://doclib.ngxgroup.com/Financial_NewsDocs/40417_MTN_NIGERIA_COMMUNICATIONS_PLC-MTN_NIGERIA_EARNINGS_RELEASE_FY_2023_CORPORATE_ACTIONS_MARCH_2024.pdf#page=6)
- **Coverage gaps and filing categorisation.** DANGCEM's FY2024 document containing audited annual statements appears as `q4` in the extracts. SEPLAT's [filing probe](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/filings-probe.json) found annual reports for FY2020–FY2025 while both financials responses were empty. Its FY2025 report presents NGN and USD columns with different scales. The report's presentation currency and units would be necessary for any future extracts. [SEPLAT FY2025 statements](https://seplatenergy.com/media/2mifu5ei/seplat-2025-integrated-report-260420-compressed.pdf#page=170)

### Reconciliation, suspected issues and reference coverage

- **Accounting identities.** 313 checkable same-filing balance sheet triples reconciled exactly as assets = liabilities + reported equity. 127 candidate snapshots were left out because operands were incomplete or conflicting. This check assesses consistency of the available components. It does not validate unrelated records or substitute for an accounting definition.
- **Duplicates and changes.** The audit found 32 exact raw duplicates, 200 within-filing conflict flags, 460 other potential value variants and 1,116 rows with a restatement marker or status. The last count includes the 65 provider `restated` rows. The conflict and variant flags are investigation leads. Some pair different statement sections or durations after truncation. [Row-level integrity evidence](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/integrity-findings.json)
- **Arithmetic and precision.** Nine rows had an independent arithmetic discrepancy between recognized scale and supplied `naira`. Eight were also reported by the production normalizer in the replay. DANGCEM group item 8205 shows a low-order precision artifact, with `16.161 N'm` paired with `16161000.000000002` instead of 16,161,000. Because its period is `col 1`, the exact statement observation still needs the filing.
- **References.** All 59,540 rows carry a URL, positive page number and source row text across 152 distinct URLs. References were sampled against filings. We did not fetch each URL or verify every page, row, aggregate or source version. The confirmed errors concern units, extracted period metadata and source categorisation. The checks do not establish a provider-wide numerical error rate.

## 7. What the engine can resolve and what needs more data

| Deterministic processing can address | Additional evidence or inputs are required for |
| --- | --- |
| Preserve raw labels, source fields, values and checks through parsing. Group by issuer, scope, statement and cited filing. Keep source and observation years distinct. | Missing extracts, including all SEPLAT financial rows and the affected DANGCEM annual balance sheets. Use an entitled original filing source. |
| Parse exact dates, validated fiscal calendars and verified annual or quarterly column headings. Preserve reported YTD flows. Derive a discrete quarter from two compatible YTD observations when their boundaries, scope, currency and filing basis align. | Missing column headings and truncated dates, effective fiscal calendar and reporting entity changes, and any quarter lacking a documented direct or YTD derivation. |
| Normalize known unit scales with decimal arithmetic, validate scale against the amount and cited cell, and preserve source amounts and signs. Deduplicate exact records while retaining original references. | `N?`, contradictory currency or per-share scales, share capital versus ordinary share counts, EPS denominator notes, split and issuance events, lease and cash restrictions, and confirmed superseding report versions. |
| Apply statement and industry-aware aliases with explicit stock/flow and attribution. Derive total equity as assets minus liabilities when scope, date, currency and source edition align. Reconcile only with independently reported equity. | Concepts that lack complete nonoverlapping components, ordinary equity attribution, EBITDA bridges, strict interest expense, and inputs for dated market or valuation calculations. |

## 8. Provider decision

Keep TickerNG in the acquisition path for filing discovery and traceable candidate amounts. Its original-report URLs, page references and group/company controls make targeted verification possible. Base the engine's readiness on **required observations per issuer, statement, scope and fiscal window**. Start with the conditional historical calculations and explicit acceptance checks for period, accounting concept, scope, currency, units and version. Track acquisition bytes and latency, then measure mapping coverage, unresolved periods and reconciliation failures separately. The largest current bottleneck is turning broad extracts into comparable observations. The strongest counterexamples are SEPLAT, where processing cannot recover missing inputs, and MTNN's Q3 comparative, where original headers are essential.

An engine expected to cover these five issuers needs a verified filing path alongside the extracted statement feed. Before wider adoption, obtain provider clarification on durable data retention, coverage for SEPLAT and omitted audited balances, fiscal column metadata, kobo labeling, response filtering and the vintage of the data. This sample supports a limited provider role pending those answers. [TickerNG API documentation](https://www.tickerng.com/developers) · [TickerNG terms](https://www.tickerng.com/terms)

## Evidence files

- [Raw statement bodies and SEPLAT filing response](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/raw) · [Capture manifest and hashes](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/manifest.json) · [SEPLAT filing probe](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/filings-probe.json)
- [Observation years](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/year-coverage.csv) · [Filing years and statement kinds](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/filing-coverage.csv)
- [All raw period labels](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/period-labels.csv) · [Period format classes](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/period-formats.csv) · [Raw financial line items](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/line-items.csv)
- [Calculation coverage](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/core-formula-coverage.csv) · [Calculation windows](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/core-formula-windows.csv) · [Calculation totals](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/core-formula-summary.json)
- [Processing issues](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/processing-issues.csv) · [Integrity examples](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/integrity-findings.json) · [Audit totals](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/audit-summary.json)
- [Capture script](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/collect.cjs) · [Inspection script](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/inspect.cjs) · [Filing matrix script](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/filing-coverage.cjs) · [Core formula scoring script](/C:/Users/ehino/AppData/Local/Temp/stock-buddy-tickerng-audit/2026-12-27-financial-history/score-core-formulas.cjs)

The evidence files are in the workstation's temporary audit directory. For an item reference, open the named raw JSON and locate the zero-based position in `items`. The raw response files preserve provider values and status fields. The CSVs and script outputs are derived audit evidence.
