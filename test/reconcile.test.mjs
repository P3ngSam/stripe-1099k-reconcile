import assert from 'node:assert/strict';
import { reconcileCsvTexts } from '../bin/reconcile.mjs';

const proc = [
  'id,Created (UTC),reporting_category,Description,Gross,Fee,Net,Status',
  'ch_1,2026-11-02 10:15,charge,Annual Plan,1200.00,35.10,1164.90,available',
  'po_1,2026-11-05 00:00,payout,STRIPE TRANSFER,-1164.90,0.00,-1164.90,paid',
  'ch_2,2026-12-28 19:50,charge,Renewal,800.00,23.50,776.50,available',
  'po_2,2026-12-30 00:00,payout,IN TRANSIT,-776.50,0.00,-776.50,in_transit',
  'ch_bad,2026-12-29 01:00,charge,Failed,500.00,0.00,500.00,failed',
].join('\n');
const bank = [
  'Posting Date,Description,Amount',
  '11/08/2026,STRIPE TRANSFER,1164.90',
  '12/01/2026,OWNER WIRE,2000.00',
].join('\n');

const r = reconcileCsvTexts({ processorText: proc, bankText: bank, box1aGrossCents: 200000 });
assert.equal(r.grossSalesCents, 200000);
assert.equal(r.feesCents, -5860);
assert.equal(r.conservationResidualCents, 0);
assert.equal(r.journalResidualCents, 0);
assert.equal(r.box1aVarianceCents, 0);
assert.equal(r.matchedPayouts, 1);
assert.equal(r.inTransitPayouts, 1);
assert.equal(r.unmatchedBankDeposits, 1);

// Amazon Seller Central Flat File V2 Settlement Report (TSV)
const amzHeader = [
  'settlement-id','settlement-start-date','settlement-end-date','deposit-date','total-amount','currency',
  'transaction-type','order-id','merchant-order-id','adjustment-id','shipment-id','marketplace-name',
  'amount-type','amount-description','amount','fulfillment-id','posted-date','posted-date-time',
  'order-item-code','merchant-order-item-id','merchant-adjustment-item-id','sku','quantity-purchased','promotion-id',
].join('\t');
const amzTsv = [
  amzHeader,
  '90012345\t2026-12-01T00:00:00Z\t2026-12-15T00:00:00Z\t2026-12-18T08:00:00Z\t75.20\tUSD\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t',
  '90012345\t\t\t\t\tUSD\tOrder\t111-222\t\t\t\tAmazon.com\tItemPrice\tPrincipal\t120.00\tAFN\t2026-12-03\t\t\t\t\tSKU-1\t1\t',
  '90012345\t\t\t\t\tUSD\tOrder\t111-222\t\t\t\tAmazon.com\tItemPrice\tTax\t8.40\tAFN\t2026-12-03\t\t\t\t\tSKU-1\t1\t',
  '90012345\t\t\t\t\tUSD\tOrder\t111-222\t\t\t\tAmazon.com\tItemWithheldTax\tMarketplaceFacilitatorTax-Principal\t-8.40\tAFN\t2026-12-03\t\t\t\t\tSKU-1\t1\t',
  '90012345\t\t\t\t\tUSD\tOrder\t111-222\t\t\t\tAmazon.com\tItemFees\tCommission\t-18.00\tAFN\t2026-12-03\t\t\t\t\tSKU-1\t1\t',
  '90012345\t\t\t\t\tUSD\tOrder\t111-222\t\t\t\tAmazon.com\tItemFees\tFBAPerUnitFulfillmentFee\t-6.80\tAFN\t2026-12-03\t\t\t\t\tSKU-1\t1\t',
  '90012345\t\t\t\t\tUSD\tRefund\t111-333\t\t\t\tAmazon.com\tItemPrice\tPrincipal\t-25.00\tAFN\t2026-12-09\t\t\t\t\tSKU-2\t1\t',
  '90012345\t\t\t\t\tUSD\tRefund\t111-333\t\t\t\tAmazon.com\tItemFees\tCommission\t3.75\tAFN\t2026-12-09\t\t\t\t\tSKU-2\t1\t',
  '90012345\t\t\t\t\tUSD\tServiceFee\t\t\t\t\tAmazon.com\tCost of Advertising\tTransactionTotalAmount\t-10.00\t\t2026-12-12\t\t\t\t\t\t\t',
  '90012345\t\t\t\t\tUSD\tother-transaction\t\t\t\t\t\tCurrent Reserve Amount\tCurrent Reserve Amount\t11.25\t\t2026-12-15\t\t\t\t\t\t\t',
].join('\n');
const ar = reconcileCsvTexts({
  processorText: amzTsv,
  bankText: 'Posting Date,Description,Amount\n12/20/2026,AMAZON PAYMENTS,75.20\n',
  box1aGrossCents: 12840,
});
assert.equal(ar.expectedNetCents, 7520);
assert.equal(ar.reserveDeltaCents, 0);
assert.equal(ar.conservationResidualCents, 0);
assert.equal(ar.journalResidualCents, 0);
assert.equal(ar.matchedPayouts, 1);
console.log('ALL stripe-1099k-reconcile TESTS PASSED (incl. Amazon V2 TSV)');
