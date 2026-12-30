# Financial period pilot

The December 25, 2026 dry run used live consolidated TickerNG financials with `statement=all` and `includeUnverified=false`. Run it again with `pnpm.cmd exec ts-node scripts/check-financial-period-labels.ts`. The script uses the configured financials client and prints aggregate counts. It makes no database calls.

| Ticker | Rows | Exact end and duration | Exact end only | Month only | Year only | End unresolved |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ZENITHBANK | 5,279 | 1,083 | 1,265 | 0 | 158 | 2,773 |
| MTNN | 4,926 | 1,553 | 701 | 0 | 711 | 1,961 |
| GTCO | 3,735 | 0 | 0 | 3,735 | 0 | 0 |

These counts measure what the label says. A flow still needs a fiscal calendar and a matching boundary before it can get a start date. An exact end date on a balance-sheet row can describe an as-of observation. The unresolved bucket includes damaged labels that still contain a duration.

## Filing checks

- **Zenith Bank.** The 2025 annual report establishes January 1–December 31, 2025. The API's twelve-month December 2025 label has enough detail to resolve against that range. [Zenith balance sheet and statement of changes in equity](https://www.digital.zenithbank.com/pdfs/annualreport2025.pdf#page=166)
- **MTN Nigeria.** The September 2026 API income labels for three and nine months end on the same day. On MTN's December year-end calendar, the resolver returns July 1–September 30 and January 1–September 30 respectively. [MTN fiscal year-end](https://www.mtn.ng/investors/shareholders/frequently-asked-questions/)
- **GTCO.** The `Sep-2026` income label identifies a month. Matching the line item, amount, unit, and group scope to the cited statement confirms the year-to-date period for the examples reviewed. The filing has a separate three-month statement. The API did not contain the three-month interest income or net interest income figures checked for this pilot. A future import needs a verified, unique match to a filing column before it assigns such a row a duration. [Year-to-date statement](https://gtco-plc.files.svdcdn.com/production/financial-information/Guaranty-Trust-Holding-Company-Q3-2026-Financial-Statements.pdf?dm=1793176501#page=7) · [Three-month statement](https://gtco-plc.files.svdcdn.com/production/financial-information/Guaranty-Trust-Holding-Company-Q3-2026-Financial-Statements.pdf?dm=1793176501#page=9)
- **Guinness Nigeria.** The nine months ended March 31, 2025 started July 1, 2024. The resolver assigns them to Q3 of FY2025. The later 18-month transition to a December year-end requires its own reviewed boundaries and stays outside full-year comparisons. [Nine-month results](https://www.guinness-nigeria.com/wp-content/uploads/2026/08/Guinness-Nig-Plc-Q3-F25-Results-Publication.pdf#page=1) · [Year-end change](https://www.guinness-nigeria.com/press-release/guinness-nigeria-marks-75-years-of-excellence-returns-to-profitability-at-landmark-agm/)

## Annual comparison

One live GTCO provider row matched each of the FY2024 and FY2025 consolidated total profit columns in the existing annual filing review. Both rows were reported in thousands of naira. Each match ties the amount to its reviewed fiscal period and filing page. [GTCO 2025 annual income statement](https://gtco-plc.files.svdcdn.com/production/annual-reports/2025-annual-report/GTCO-2025-Annual-Report.pdf?dm=1776845247#page=127)
