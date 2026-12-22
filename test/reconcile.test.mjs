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
console.log('ALL stripe-1099k-reconcile TESTS PASSED');
