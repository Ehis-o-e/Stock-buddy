# Reviewed fiscal periods

`FINANCIAL_PERIOD_REVIEW_DIR` points to the operator-managed directory of reviewed issuer calendars. Put each issuer's review in `<TICKER>.json` and keep approved local PDFs beside it. Every app instance that imports financials needs access to the same reviews. The importer retains provider-only dates and citations for issuers without a review file.

Each review has three required parts and optional accounting notes.

- `ticker` identifies the stored issuer.
- `documents` maps review keys to original filing metadata. Include the SHA-256 of the reviewed PDF and its physical page count. If TickerNG cites a verified mirror, add the exact citation URL to `providerUrls`. Set `providerPagesArePdfPositions` only when the page convention is established for that filing. Use `providerPages` for a reviewed mapping from the provider's page hint to the one-based physical page.
- `calendars` records exact inclusive `start` and `end` dates, the issuer's `fiscalYear`, and `kind` (`ANNUAL` or `TRANSITION`). Cite the audited annual PDF and physical page for each boundary. An opening with `kind: PREVIOUS_CLOSE` also records the previous closing date and a separate citation for continuity. A transition retains its actual dates outside full-year flow calculations.
- `accounting` records reviewed notes for an exact annual end and reporting scope. Record an EPS `basisKey` only after checking the ordinary-share and adjustment basis across periods. The same key means the figures are comparable. `nonOrdinaryEquity` and `nonOrdinaryEarnings` record verified deductions in base currency units. An explicit zero needs a filing citation. For group equity, the derivation also requires a dated non-controlling-interest balance or a reviewed `absentNonControllingEquity` citation.

For incomplete provider labels, register the statement pages with `file` and `statements` on the cited document. Review each statement heading, printed units, and group or company column in the PDF. Record the column heading, reporting scope, exact dates, and horizontal bounds in PDF points. When one page has several tables, give each table a vertical `region` measured from the bottom of the page. Include the other plausible columns so repeated amounts can be detected. Use a null column start for a balance sheet.

The importer checks the local PDF hash, statement headings, scope, units, and exact normalized amount before using a matched cell. A layout it cannot match uniquely stays `PERIOD_UNCONFIRMED`. It fetches no PDFs from provider-supplied URLs and stores no PDF text. The [review schema](../src/modules/financials/financial-period-review.schema.ts) defines every field. The [synthetic test review](../tests/fixtures/financial-period-review.ts) gives a working example.

An `earningsPerShare` block on the income statement gives the printed heading, unit heading, unit, and vertical region. Within that block the importer recognizes `Basic` and `Diluted`. A `parentProfit` block similarly identifies the exact parent-holder label within the profit attribution heading. The importer verifies each amount against its column. It ties the accounting note to the matched annual fact after verifying the cell.

## Refresh annual statement data

The financials response separates `availableYears` from `annualYears`, which counts years with dated annual inputs for each requested statement. Its default response covers five years. An import also retains the preceding year for opening balances and growth. The refresh check looks for core annual inputs such as EPS and year-end assets. The operator command below forces an import of one issuer and accepts an optional `--scope=company` for standalone accounts.

```powershell
pnpm exec ts-node scripts/refresh-financials.ts GTCO
```

## Preview existing observations

Apply the fiscal-period migration on the target test database and configure an approved review for the issuer. The following command reads stored provider rows and reports counts without writing anything.

```powershell
pnpm exec ts-node scripts/backfill-financial-periods.ts GTCO
```

`--provider-year=YYYY` bounds the scan by the year originally stored on the provider observation. Add `--apply` to save an approved run. The original rows retain their original label and dates. For resolved rows, the importer saves the confirmed dates, filing citation, and calendar proof in a separate record. Check the accepted figures and dates in `GET /api/v1/stocks/:ticker/financials?year=YYYY`.

The repository includes synthetic test reviews. Issuer reviews, permission to process each PDF, and permanent commercial provider storage rights need confirmation before a live backfill. [TickerNG terms](https://www.tickerng.com/terms)
