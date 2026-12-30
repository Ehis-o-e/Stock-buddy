import type { FinancialMetricCode, FinancialUnitKind } from '@prisma/client';

type Statement = 'income' | 'balance' | 'cashflow';
type Metric = {
    aliases: readonly string[];
    statements: readonly Statement[];
    unitKind: FinancialUnitKind;
};

/** Bump when an existing label, context, or unit conversion can produce a different interpretation. */
export const dictionaryVersion = 2;

/** Keep aliases and their admissible financial context together. Empty aliases reserve an inactive key. */
export const financialDictionary = {
    REVENUE: income(['Revenue', 'Turnover', 'Revenue from contracts with customers', 'Sales revenue']),
    COST_OF_SALES: income(['Cost of sales', 'Cost of revenue', 'Cost of goods sold',
        'Cost of goods and services sold', 'Cost of sales and services']),
    GROSS_PROFIT: income(['Gross profit', 'Gross loss', 'Gross profit or loss']),
    OPERATING_PROFIT: income(['Operating profit', 'Profit from operations', 'Operating income', 'Operating loss',
        'Loss from operations', 'Operating profit or loss', 'Profit from operating activities',
        'Profit from operating activity', 'Profit from operate activity', 'Profit from operation', 'Operate profit',
        'Operate income', 'Operating earnings', 'Operating profit and loss']),
    EBIT: income(['EBIT', 'Earnings before interest and tax', 'Earnings before interest and taxes']),
    EBITDA: income(['EBITDA', 'Earnings before interest tax depreciation and amortisation',
        'Earnings before interest taxes depreciation and amortization']),
    DEPRECIATION: metric(['income', 'cashflow'], ['Depreciation expense', 'Depreciation charge', 'Depreciation']),
    AMORTISATION: metric(['income', 'cashflow'], ['Amortisation expense', 'Amortization expense',
        'Amortisation charge', 'Amortization charge', 'Amortisation', 'Amortization']),
    FINANCE_COSTS: income(['Finance costs', 'Finance expenses', 'Financial expenses', 'Financial costs', 'Finance expense']),
    INTEREST_EXPENSE: income(['Interest expense', 'Interest cost']),
    FINANCE_INCOME: income(['Finance income', 'Financial income']),
    PROFIT_BEFORE_TAX: income(['Profit before tax', 'Profit before taxation', 'PBT', 'Income before income tax',
        'Income before tax', 'Pre-tax income', 'Profit before income tax', 'Loss before tax', 'Profit or loss before tax',
        'Loss before taxation', 'Profit or loss before taxation']),
    INCOME_TAX_EXPENSE: income(['Income tax expense', 'Taxation expense', 'Tax expense', 'Income tax credit',
        'Income tax benefit', 'Taxation charge', 'Income tax', 'Income tax charge', 'Provision for income tax']),
    NET_INCOME: income(['Profit after tax', 'Profit for the year', 'PAT', 'Net income', 'Net profit', 'Net earnings',
        'Net loss', 'Profit after taxation', 'Profit or loss after tax', 'Profit or loss for the year',
        'Profit for the period', 'Loss for the year', 'Loss for the period', 'Total profit for the year',
        'Total loss for the year', 'Profit or loss for the period', 'Profit loss for the year', 'Profit loss for the period',
        'Total profit or loss for the year', 'Total profit loss for the year', 'Net income including non-controlling interests']),
    PROFIT_ATTRIBUTABLE_TO_OWNERS: income(['Profit attributable to owners of the parent',
        'Net income attributable to owners of the parent', 'Profit attributable to equity holders of the parent',
        'Profit or loss attributable to owners of the parent', 'Loss attributable to owners of the parent',
        'Profit attributable to owners of the company', 'Net profit attributable to parent company',
        'Net profit attributable to owners of the parent', 'Net income attributable to parent company',
        'Net income attributable to the parent company', 'Net income attributable to the parent',
        'Profit attributable to the parent', 'Profit for the year attributable to owners of the parent',
        'Profit for the year attributable to owner of the parent', 'Profit for the year attributable to owners of the company',
        'Profit for the year attributable to shareholders of the parent', 'Profit attributable to shareholders of the parent company',
        'Net income attributable to equity holders of the parent company', 'Net income attributable to owner of the parent',
        'Net profit attributable to owner of the parent', 'Net income attributable to equity holder of the parent',
        'Income attributable to equity holders of the parent', 'Earnings attributable to owners of the parent',
        'Profit attributable to owner of the parent', 'Profit attributable to owner of the company']),
    PROFIT_ATTRIBUTABLE_TO_ORDINARY: income(['Profit attributable to ordinary shareholders',
        'Net income attributable to common shareholders', 'Earnings attributable to ordinary shareholders',
        'Profit or loss attributable to ordinary shareholders', 'Profit attributable to common shareholders',
        'Net income available to common shareholders', 'Net income available to common shareholders of the parent',
        'Net income available to ordinary equity owners', 'Net income available to common shareholder of the parent',
        'Net income available to ordinary equity owner', 'Income or loss attributable to common shareholders',
        'Income loss attributable to common shareholder', 'Net income attributable to common shareholder',
        'Net profit available for common stock', 'Profit attributable to ordinary equity holders of the parent',
        'Profit attributable to ordinary equity holder of the parent', 'Profit attributable to ordinary shareholder',
        'Profit attributable to ordinary shareholders of the parent company',
        'Profit attributable to ordinary shareholder of the parent company',
        'Profit attributable to the common shareholders of the company', 'Profit loss attributable to ordinary shareholder']),
    BASIC_EPS: income(['Basic earnings per share', 'Basic EPS', 'Earnings per share basic', 'Basic loss per share',
        'Basic earnings or loss per share', 'EPS basic', 'Basic earning per share', 'Earning per share basic',
        'Basic earning loss per share', 'Basic earnings per ordinary share', 'Basic earnings per common share',
        'Basic earnings or loss per ordinary share', 'Basic earnings or loss per common share',
        'Basic loss per ordinary share', 'Basic loss per common share', 'Basic earning per ordinary share',
        'Basic earning per common share', 'Basic earning loss per ordinary share', 'Basic earning loss per common share'],
        'CURRENCY_PER_SHARE'),
    DILUTED_EPS: income(['Diluted earnings per share', 'Diluted EPS', 'Earnings per share diluted', 'Diluted loss per share',
        'Diluted earnings or loss per share', 'EPS diluted', 'Dilute earning per share', 'Earning per share dilute',
        'Dilute earning loss per share', 'Dilute loss per share', 'Diluted earnings per ordinary share',
        'Diluted earnings per common share', 'Diluted earnings or loss per ordinary share',
        'Diluted earnings or loss per common share', 'Diluted loss per ordinary share', 'Diluted loss per common share',
        'Dilute earning per ordinary share', 'Dilute earning per common share', 'Dilute earning loss per ordinary share',
        'Dilute earning loss per common share', 'Dilute loss per common share', 'Dilute loss per ordinary share'],
        'CURRENCY_PER_SHARE'),
    TOTAL_ASSETS: balance(['Total assets', 'Total group assets', 'Total consolidated assets']),
    CURRENT_ASSETS: balance(['Current assets', 'Total current assets']),
    NONCURRENT_ASSETS: balance(['Non-current assets', 'Total non-current assets', 'Total noncurrent assets']),
    CASH_AND_EQUIVALENTS: balance(['Cash and cash equivalents', 'Cash and cash equivalent']),
    RESTRICTED_CASH: balance(['Restricted cash', 'Cash subject to restrictions']),
    TRADE_RECEIVABLES: balance(['Trade receivables', 'Net trade receivables', 'Trade receivables net', 'Accounts receivable trade']),
    INVENTORIES: balance(['Inventories', 'Inventory', 'Total inventories']),
    OTHER_OPERATING_CURRENT_ASSETS: inactive(),
    CURRENT_LIABILITIES: balance(['Current liabilities', 'Total current liabilities']),
    NONCURRENT_LIABILITIES: balance(['Non-current liabilities', 'Total noncurrent liabilities', 'Total non-current liabilities']),
    TOTAL_LIABILITIES: balance(['Total liabilities', 'Total group liabilities', 'Total consolidated liabilities']),
    TRADE_PAYABLES: balance(['Trade payables', 'Accounts payable trade']),
    OTHER_OPERATING_CURRENT_LIABILITIES: inactive(),
    CURRENT_BORROWINGS: balance(['Current borrowings', 'Short-term loans', 'Short-term borrowings', 'Current loans',
        'Current portion of borrowings']),
    NONCURRENT_BORROWINGS: balance(['Non-current borrowings', 'Long-term loans', 'Long-term borrowings', 'Non-current loans',
        'Noncurrent borrowings']),
    CURRENT_LEASE_LIABILITIES: balance(['Current lease liabilities', 'Current lease obligations', 'Lease liabilities current']),
    NONCURRENT_LEASE_LIABILITIES: balance(['Non-current lease liabilities', 'Non-current lease obligations',
        'Long-term lease liabilities', 'Lease liabilities noncurrent']),
    TOTAL_EQUITY: balance(['Total equity', 'Total group equity', 'Total consolidated equity']),
    EQUITY_ATTRIBUTABLE_TO_OWNERS: balance(['Equity attributable to owners of the parent',
        'Capital and reserves attributable to equity holders of the parent entity',
        'Equity attributable to equity holders of the parent', 'Equity attributable to shareholders of the parent',
        'Equity attributable to parent company', 'Equity attributable to the parent company', 'Equity attributable to the parent',
        'Equity attributable to owners of the group', 'Equity attributable to owner of the group',
        'Equity attributable to owners of the bank', 'Equity attributable to owners of the company',
        'Equity attributable to owners of the parent company', 'Equity attributable to owner of the parent',
        'Equity attributable to owner of parent', 'Equity attributable to owner of the parent company',
        'Equity attributable to equity holders of the bank', 'Equity attributable to equity holders of the company',
        'Equity attributable to equity holder of the parent', 'Equity attributable to equity holders of the parent company',
        'Equity attributable to shareholders of the parent company', 'Equity attributable to stockholders of the parent',
        'Equity attributable to parent company shareholders']),
    ORDINARY_EQUITY: balance(["Ordinary shareholders' equity", 'Common shareholders equity', 'Ordinary shareholders equity',
        'Ordinary shareholder equity', 'Ordinary equity', 'Common equity', 'Common stockholders equity',
        'Common stockholder equity', "Common shareholders' equity", 'Equity attributable to ordinary shareholders',
        'Equity attributable to common shareholders', 'Equity attributable to ordinary equity holders',
        "Ordinary equity holders' equity"]),
    NON_CONTROLLING_INTERESTS: balance(['Non-controlling interests', 'Minority interests', 'Noncontrolling interests',
        'Minority interest', 'Non-controlling interests in equity']),
    PREFERRED_EQUITY: inactive(),
    OPERATING_CASH_FLOW: cashflow(['Net cash generated from operating activities', 'Net cash provided by operating activities',
        'Net cash from operating activities', 'Net cash flow from operating activities', 'Net cash used in operating activities',
        'Net cash generated by operating activities', 'Operating cash flow', 'Net cash flows generated from operating activities']),
    CASH_GENERATED_FROM_OPERATIONS: cashflow(['Cash generated from operations', 'Cash used in operations']),
    PPE_PURCHASES: cashflow(['Purchase of PPE', 'Acquisition of PPE', 'Purchase of property plant and equipment',
        'Acquisition of property plant and equipment', 'Payments for property plant and equipment']),
    INTANGIBLE_PURCHASES: cashflow(['Purchase of intangible assets', 'Acquisition of intangible assets',
        'Payments for intangible assets']),
    OTHER_CAPITAL_INVESTMENT: inactive(),
    CAPEX: cashflow(['Capital expenditure', 'CapEx', 'Capital expenditures']),
    BORROWING_PROCEEDS: cashflow(['Proceeds from loans', 'Proceeds from borrowings', 'Proceeds from debt']),
    BORROWING_REPAYMENTS: cashflow(['Repayment of loans', 'Repayment of borrowings', 'Repayments of borrowings',
        'Repayment of borrowing principal', 'Repayments of loans']),
    LEASE_PRINCIPAL_PAYMENTS: cashflow(['Principal payments on lease liabilities', 'Principal repayments of lease liabilities']),
    DIVIDENDS_PAID: cashflow(['Dividends paid', 'Payment of dividends', 'Cash dividends paid']),
    INTEREST_PAID: cashflow(['Interest paid', 'Cash interest paid', 'Payment of interest']),
    INCOME_TAX_PAID: cashflow(['Income tax paid', 'Income taxes paid', 'Payment of income tax']),
    ORDINARY_SHARES_OUTSTANDING: balance(['Number of ordinary shares outstanding', 'Common shares outstanding',
        'Number of common shares outstanding'], 'SHARES'),
    WEIGHTED_AVG_BASIC_SHARES: income(['Weighted average number of shares outstanding basic',
        'Basic weighted average shares outstanding', 'Weighted average number of ordinary shares outstanding basic'], 'SHARES'),
    WEIGHTED_AVG_DILUTED_SHARES: income(['Diluted weighted average shares outstanding',
        'Weighted average number of diluted shares outstanding', 'Weighted average number of shares outstanding diluted'], 'SHARES'),
    SHARE_PRICE: inactive(),
    MARKET_CAP: inactive(),
    DIVIDEND_PER_SHARE: income(['Dividend per ordinary share', 'Dividend per share'], 'CURRENCY_PER_SHARE'),
    EQUITY_MARKET_VALUE: inactive(),
    DEBT_MARKET_VALUE: inactive(),
    RISK_FREE_RATE: inactive(),
    EQUITY_BETA: inactive(),
    EQUITY_RISK_PREMIUM: inactive(),
    COST_OF_DEBT: inactive(),
    TERMINAL_GROWTH_RATE: inactive(),
    FORECAST_TAX_RATE: inactive(),
    FORECAST_REVENUE_GROWTH: inactive(),
    FORECAST_OPERATING_MARGIN: inactive(),
    FORECAST_CAPEX_RATIO: inactive(),
    FORECAST_NWC_RATIO: inactive(),
    NON_OPERATING_ASSETS: inactive(),
    PREFERRED_CLAIMS: inactive(),
    GROSS_EARNINGS: income(['Gross earnings']),
    INTEREST_INCOME: income(['Interest income', 'Interest and similar income', 'Total interest income', 'Interest revenue']),
    BANK_INTEREST_EXPENSE: income(['Interest and similar expense', 'Interest and similar expenses']),
    NET_INTEREST_INCOME: income(['Net interest income', 'Net interest revenue']),
    FEE_COMMISSION_INCOME: income(['Fee and commission income', 'Fees and commission income', 'Commission and fee income',
        'Fee commission income']),
    NET_FEE_COMMISSION_INCOME: income(['Net fee and commission income', 'Net commission and fee income',
        'Net fee commission income']),
    CREDIT_IMPAIRMENT_EXPENSE: income(['Credit impairment losses', 'Credit impairment expense']),
    CUSTOMER_DEPOSITS: balance(['Deposits from customers', 'Customer deposits']),
    LOANS_TO_CUSTOMERS: inactive(),
    REGULATORY_CAPITAL_RATIO: balance(['Capital adequacy ratio'], 'RATIO'),
    NON_PERFORMING_LOAN_RATIO: balance(['Non-performing loan ratio', 'Non-performing loans ratio', 'NPL ratio'], 'RATIO'),
    FINANCING_CASH_FLOW: cashflow(['Financing cash flow', 'Finance cash flow', 'Cash flow from financing activities',
        'Cash flow from finance activity', 'Net cash from financing activities', 'Net cash from finance activity',
        'Net cash flow from financing activities', 'Net cash flow from finance activity',
        'Net cash generated from financing activities', 'Net cash generate from finance activity',
        'Net cash provided by financing activities', 'Net cash provide by finance activity',
        'Net cash used in financing activities', 'Net cash use in finance activity',
        'Net cash flow provided by financing activities', 'Net cash flow used in financing activities']),
    INVESTING_CASH_FLOW: cashflow(['Investing cash flow', 'Invest cash flow', 'Cash flow from investing activities',
        'Cash flow from invest activity', 'Cash flow from investment activity', 'Net cash from investing activities',
        'Net cash from invest activity', 'Net cash flow from investing activities', 'Net cash flow from invest activity',
        'Net cash flow from investment activity', 'Net cash generated from investing activities',
        'Net cash generate from invest activity', 'Net cash provided by investing activities', 'Net cash provide by invest activity',
        'Net cash used in investing activities', 'Net cash use in invest activity', 'Net cash flow provided by investing activities',
        'Net cash flow used in investing activities']),
    PROFIT_FROM_CONTINUING_OPERATIONS: income(['Profit continuing', 'Profit from continuing operations',
        'Profit from continue operation', 'Profit from continuing operations after tax', 'Profit from continue operation after tax',
        'Profit or loss from continuing operations', 'Profit loss from continue operation', 'Income from continuing operations',
        'Income from continue operation', 'Net income from continuing operations', 'Net income from continue operation',
        'Net profit from continuing operations', 'Net profit from continue operation', 'Net loss from continuing operations',
        'Loss from continuing operations']),
    TOTAL_EQUITY_AND_LIABILITIES: balance(['Total equity and liabilities', 'Total liabilities and equity', 'Equity and liabilities',
        'Equity and liability', 'Liabilities and equity', 'Liability and equity', 'Total liabilities and shareholders equity',
        'Liabilities and shareholders equity', 'Liability and shareholder equity', 'Liabilities and stockholders equity',
        'Liability and stockholder equity', 'Shareholder equity and liability']),
    DEPRECIATION_AND_AMORTISATION: metric(['income', 'cashflow'], ['Depreciation and amortisation',
        'Depreciation and amortization', 'Depreciation and amortisation expense', 'Depreciation and amortization expense',
        'Depreciation amortisation', 'Depreciation amortization', 'Amortisation and depreciation', 'Amortization and depreciation',
        'Amortisation and depreciation expense', 'Amortization and depreciation expense', 'D&A', 'D and A']),
    NET_OPERATING_INCOME: income(['Net operating income', 'Net operate income']),
    NON_INTEREST_INCOME: income(['Non-interest income', 'Total non-interest income', 'Noninterest income']),
    GROSS_REVENUE: income(['Gross revenue', 'Gross operating revenue', 'Gross operate revenue']),
    NET_REVENUE: income(['Net revenue', 'Net operating revenue', 'Net operate revenue']),
    OPERATING_REVENUE: income(['Operating revenue', 'Operate revenue', 'Total operating revenue']),
    NET_SALES: income(['Net sales', 'Net sale', 'Net sales revenue'])
} satisfies Record<FinancialMetricCode, Metric>;

const aliases = indexAliases(financialDictionary);

/** Verified historical aliases scoped to the naming review of archived captures. */
export const historicalAliases = indexAliases({
    // TickerNG audit, MTNN FY2025 group cash flow, item 746.
    PPE_PURCHASES: { aliases: ['Acquisition of property and equipment'] }
});

/** Normalize spelling separators only. Words carrying accounting meaning survive the lookup. */
export function normalizeLineItem(label: string) {
    return label.normalize('NFKC').toLowerCase().replace(/[\u2019']/g, '')
        .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/** TickerNG may append group and company cells after the printed line label. */
export function printedFinancialLabel(row: string) {
    const separator = row.indexOf('  |  ');
    if (separator < 0) return row;
    const cells = row.slice(separator + 5);
    return cells.startsWith('Group ') || cells.startsWith('Company ') ? row.slice(0, separator) : row;
}

/** Return every canonical key that has this exact normalized alias. Inactive keys never match. */
export function metricCandidates(label: string): ReadonlySet<FinancialMetricCode> | undefined {
    return aliases.get(normalizeLineItem(label));
}

/** Index each normalized alias once and preserve cross-key collisions for context validation. */
export function indexAliases(dictionary: Partial<Record<FinancialMetricCode, Pick<Metric, 'aliases'>>>)
    : ReadonlyMap<string, ReadonlySet<FinancialMetricCode>> {
    const index = new Map<string, Set<FinancialMetricCode>>();
    for (const code of Object.keys(dictionary) as FinancialMetricCode[]) {
        for (const alias of dictionary[code]?.aliases ?? []) {
            const label = normalizeLineItem(alias);
            const codes = index.get(label) ?? new Set<FinancialMetricCode>();
            codes.add(code);
            index.set(label, codes);
        }
    }
    return index;
}

/** Declare one income-statement context. The default unit is a monetary amount. */
function income(aliases: string[], unitKind: FinancialUnitKind = 'CURRENCY') {
    return metric(['income'], aliases, unitKind);
}

/** Declare one point-in-time balance-sheet context. */
function balance(aliases: string[], unitKind: FinancialUnitKind = 'CURRENCY') {
    return metric(['balance'], aliases, unitKind);
}

/** Declare one cash-flow context in base currency units. */
function cashflow(aliases: string[]) {
    return metric(['cashflow'], aliases);
}

/** Declare the statement and unit combinations that can identify a reported fact. */
function metric(statements: Statement[], aliases: string[], unitKind: FinancialUnitKind = 'CURRENCY'): Metric {
    return { aliases, statements, unitKind };
}

/** Retain a canonical key without making it available to the statement importer. */
function inactive(): Metric {
    return metric([], []);
}
