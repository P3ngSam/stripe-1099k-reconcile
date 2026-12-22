# stripe-1099k-reconcile

Zero-dependency local CLI that reconciles **Stripe**, **Shopify Payments**, **PayPal**, and **Amazon Seller Central Flat File V2 (TSV)** exports against bank deposits and **IRS Form 1099-K Box 1a** using exact **integer-cent double-entry accounting** (`Debits = Credits`, `$0.00` residual).

**Zero uploads. Zero store OAuth. Runs 100% offline in Node 18+.**

> [中文说明](./README.zh-CN.md)

## Why?

Form 1099-K reports **gross** payments, while bank feeds only show **net** lump-sum payouts after refunds, disputes, fees, and cross-year timing differences (e.g., Dec 30 payout landing Jan 3). Mismatches cause tax-season headaches and IRS discrepancy notices.

## Quick Start

```bash
node bin/reconcile.mjs --bank checking.csv --box1a 7990.00 stripe.csv
# JSON output for scripts / automation:
node bin/reconcile.mjs --json --bank checking.csv --box1a 7990.00 stripe.csv
```

What it outputs:
- Exact Gross Sales, Refunds, Chargebacks, Fees, Expected Net, Payouts Sent, and In-Transit Reserve Delta
- **Amazon Settlement V2 TSV**: handles `MarketplaceFacilitatorTax` withheld, FBA/commission fees, fee refunds, and reserve adjustments sign-safely with `$0.00` residual
- Conservation-proof balanced Clearing Account Journal Entry (`Debits = Credits`, `$0.00` residual)
- Payout-to-Bank settlement matching (`-1/+5` days) flagging Dec 30 → Jan 3 in-transit transfers and non-processor bank wires
- Form 1099-K Box 1a variance check

## Run Tests

```bash
npm test
```

## Prefer a 4-Tab Live-Formula CPA Excel Workpaper?

Drop CSVs visually offline and export a 4-tab live-formula `.xlsx` workpaper (`1099-K Bridge`, `Clearing Journal`, `Payout Matching`, `Cleaned Ledger`) + QuickBooks/Xero Journal Entry CSV: [LocalStatement 1099-K & Payout Reconciler](https://localstatement.p3ngsam.com/reconcile/).

> Disclaimer: Auxiliary bookkeeping tool — not tax, legal, or CPA advice.

## License

MIT — Copyright (c) 2026 P3ngSam
