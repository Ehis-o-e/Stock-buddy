# Stock Buddy Financial Engine

This Phase 0 specification is the active list of **40 core formulas**. It defines calculation requirements for planning. The [Financials guide](README.md#financial-data-normalization) describes the running data import, and the [TickerNG audit](docs/tickerng-historical-data-audit.md#5-calculation-coverage) tracks evidence for these formulas.

The [Phase 1 historical input inventory](docs/phase-1-historical-financial-inputs.md) maps inputs, reporting periods, and evidence gaps for formulas #1–16 and #26.

## Calculation requirements matrix

### Historical growth

| # | Metric | Formula | Required values |
| ---: | --- | --- | --- |
| 1 | Revenue Growth | `(Current Revenue − Previous Revenue) / Previous Revenue × 100` | Current and previous revenue |
| 2 | Net Income Growth | `(Current Net Income − Previous Net Income) / Previous Net Income × 100` | Current and previous net income |
| 3 | EPS Growth | `(Current EPS − Previous EPS) / Previous EPS × 100` | Current and previous EPS |
| 4 | Revenue CAGR | `(Ending Revenue / Beginning Revenue)^(1/n) − 1` | Ending revenue, beginning revenue, number of annual intervals |

### Profitability and efficiency

| # | Metric | Formula | Required values |
| ---: | --- | --- | --- |
| 5 | Gross Profit Margin | `Gross Profit / Revenue × 100` | Gross profit, revenue |
| 6 | Operating Profit Margin | `Operating Profit / Revenue × 100` | Operating profit, revenue |
| 7 | Net Profit Margin | `Net Income / Revenue × 100` | Net income, revenue |
| 8 | ROE | `Net Income Attributable to Ordinary Shareholders / Average Ordinary Equity × 100` | Attributable net income, opening and closing ordinary equity |
| 9 | ROA | `Net Income / Average Total Assets × 100` | Net income, opening and closing total assets |

### Cash flow analysis

| # | Metric | Formula | Required values |
| ---: | --- | --- | --- |
| 10 | OCF to Net Income | `Operating Cash Flow / Net Income` | Operating cash flow, net income |
| 11 | Simplified Free Cash Flow | `Operating Cash Flow − CapEx` | Operating cash flow, capital expenditure |
| 12 | Free Cash Flow Margin | `FCF / Revenue × 100` | Free cash flow, revenue |

### Financial health

| # | Metric | Formula | Required values |
| ---: | --- | --- | --- |
| 13 | Debt-to-Equity | `Total Debt / Total Equity` | Interest-bearing debt, total equity |
| 14 | Net Debt | `Total Debt − Cash and Cash Equivalents` | Total debt, cash and cash equivalents |
| 15 | Current Ratio | `Current Assets / Current Liabilities` | Current assets, current liabilities |
| 16 | Interest Coverage | `EBIT / Interest Expense` | EBIT, interest expense |

### Market valuation and dividends

| # | Metric | Formula | Required values |
| ---: | --- | --- | --- |
| 17 | P/E | `Share Price / EPS` | Share price, EPS |
| 18 | P/B | `Share Price / Book Value Per Share` | Share price, ordinary equity, outstanding ordinary shares |
| 19 | EV/EBITDA | `Enterprise Value / EBITDA` | Share price, outstanding shares, debt, cash, EBIT, depreciation, amortisation, applicable EV adjustments |
| 20 | Dividend Yield | `Annual Dividend Per Share / Share Price × 100` | Annual dividend per share, share price |

### Financial forecasting

| # | Metric | Formula | Required values |
| ---: | --- | --- | --- |
| 21 | Forecast Revenue | `Previous Revenue × (1 + Growth Rate)` | Previous revenue, assumed growth rate |
| 22 | Forecast EBIT | `Forecast Revenue × Operating Margin` | Forecast revenue, assumed operating margin |
| 23 | NOPAT | `EBIT × (1 − Tax Rate)` | EBIT, tax rate |
| 24 | Forecast D&A | `Forecast Revenue × D&A Ratio` | Forecast revenue, assumed D&A-to-revenue ratio |
| 25 | Forecast CapEx | `Forecast Revenue × CapEx Ratio` | Forecast revenue, assumed CapEx-to-revenue ratio |
| 26 | Change in Operating NWC | `Current Operating NWC − Previous Operating NWC` | Current and previous operating working capital |
| 27 | FCFF | `NOPAT + D&A − CapEx − Change in NWC` | NOPAT, depreciation, amortisation, CapEx, change in operating NWC |

### Discount rate calculations

| # | Metric | Formula | Required values |
| ---: | --- | --- | --- |
| 28 | Cost of Equity | `Risk-Free Rate + Beta × Equity Risk Premium` | Risk-free rate, beta, equity risk premium |
| 29 | After-Tax Cost of Debt | `Cost of Debt × (1 − Tax Rate)` | Pre-tax cost of debt, applicable tax rate |
| 30 | WACC | `(E / (D + E)) × Ke + (D / (D + E)) × Kd × (1 − T)` | Market value of equity, debt value, cost of equity, pre-tax cost of debt, tax rate |

### Intrinsic valuation

| # | Metric | Formula | Required values |
| ---: | --- | --- | --- |
| 31 | Discount Factor | `1 / (1 + WACC)^n` | WACC, forecast year |
| 32 | Present Value of FCFF | `FCFF / (1 + WACC)^n` | Forecast FCFF, WACC, forecast year |
| 33 | Terminal Value | `Final-Year FCFF × (1 + g) / (WACC − g)` | Final-year FCFF, terminal growth rate, WACC |
| 34 | Present Value of Terminal Value | `Terminal Value / (1 + WACC)^n` | Terminal value, WACC, forecast duration |
| 35 | Intrinsic Enterprise Value | `Sum of Present Values of FCFF + Present Value of Terminal Value` | Discounted FCFF, discounted terminal value |
| 36 | Intrinsic Value Per Share | `(Intrinsic EV − Debt + Cash ± Other Equity Adjustments) / Outstanding Shares` | Intrinsic enterprise value, debt, cash, outstanding shares, other applicable adjustments |
| 37 | Margin of Safety | `(Intrinsic Value − Market Price) / Intrinsic Value × 100` | Intrinsic value per share, market price |

### Scenario analysis

| # | Metric | Formula | Required values |
| ---: | --- | --- | --- |
| 38 | Bear Case Valuation | `DCF using bear-case assumptions` | Bear-case forecast assumptions, discount rate, terminal growth |
| 39 | Base Case Valuation | `DCF using base-case assumptions` | Base-case forecast assumptions, discount rate, terminal growth |
| 40 | Bull Case Valuation | `DCF using bull-case assumptions` | Bull-case forecast assumptions, discount rate, terminal growth |

## Input and result rules

- **Units.** Formulas with `× 100` return percentages. Revenue CAGR returns a decimal annual rate. P/E, P/B, EV/EBITDA, Current Ratio, Interest Coverage, Debt-to-Equity and OCF to Net Income return multiples. Use decimal arithmetic for money and rates. Convert percentage inputs to decimal rates for the forecast and discount formulas.
- **Timing and scope.** Match issuer, group or standalone scope, currency and accounting definition. Align flows to the same fiscal window and stock balances to the required dates. A prior fiscal close can serve as an opening balance when the dates and reporting basis align. For ROA and ROE, average the opening and closing balances. For CAGR, count whole fiscal intervals and disclose major changes in group composition when showing as-reported growth.
- **Comparison rules.** Use the existing historical convention of a positive prior base for percentage growth, positive endpoints for CAGR and positive opening and closing balances for average-asset and average-equity returns. Show a loss or turnaround status when relevant. OCF to Net Income is a cash-conversion measure with a positive net income denominator. Record a missing fact, invalid comparison or inapplicable metric separately.
- **EPS and equity.** EPS Growth counts once. Use a consistent reported basic or diluted basis across the comparison. An expressly combined EPS line can supply either basis. Ordinary ROE uses ordinary earnings and ordinary equity after applicable non-controlling and preferred claims. P/B and Intrinsic Value Per Share use dated outstanding shares of the relevant ordinary class.
- **Cash flow and debt.** Use operating cash flow and cash CapEx on a consistent basis. Identify the PP&E and applicable intangible cash purchases, with CapEx represented as a positive outflow. Define interest-bearing debt with current and non-current borrowings and a documented lease treatment. Use that policy consistently and count each claim once. Interest Coverage uses the matched interest expense. Operating NWC uses operating current assets and liabilities, with financing balances handled separately.
- **Market and assumptions.** Use a dated market quote and share count for market formulas, with the EPS period, dividend window and currency identified. Make growth, margins, tax, reinvestment ratios, rate inputs, forecast duration and scenario assumptions explicit. Terminal Value requires `WACC > g`. Market data and assumptions carry their own date and provenance.
- **Industry applicability.** Assess each formula's accounting definition for the issuer. The current coverage review excludes the generic operating-company margins, cash conversion, debt and liquidity ratios, and the corporate FCFF valuation chain where those models are unsuitable for lenders. Sector-specific substitutes would require their own explicit definitions.

## Evidence and delivery sequence

1. Use the existing [financial normalization module](src/modules/financial-normalization/) and [financial period review](docs/financial-period-import.md) to identify which historical operands the provider already supplies. Record the raw label, source filing, page, period, scope, currency and scale for each candidate.
2. Use the [Source & Evidence workflow](README.md#source--evidence) and existing [PDF reader](src/modules/financials/financial-statement-pdf.ts) to recover targeted missing inputs where permitted. Check statement or note headings and select the exact year, scope and currency column. Preserve filing versions, verification status and reasons for withheld facts.
3. Verify historical growth, profitability, cash flow and financial-health inputs first. Use DANGCEM closing assets and MTNN quarterly headings as acceptance cases. Bring SEPLAT onto the same evidence contract using its audited filings.
4. Establish the dated market inputs and model assumptions before planning market ratios, forecasts and DCF results. Return per-formula coverage and input lineage so each result can be reproduced.
