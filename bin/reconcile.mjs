#!/usr/bin/env node
/**
 * stripe-1099k-reconcile — Zero-dependency local CLI.
 * Reconciles Stripe, Shopify Payments, PayPal, and Amazon Seller Central Flat File V2 TSV exports
 * against bank deposits and IRS Form 1099-K Box 1a using exact integer-cent double-entry accounting.
 */

import fs from 'node:fs';
import path from 'node:path';

const MONTH_MAP = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

export function parseCents(raw) {
  if (raw == null) return null;
  let s = String(raw).replace(/\u00a0/g, ' ').trim();
  if (!s || s === '-' || s === '--') return null;
  let neg = false;
  if (/\bDR\b/i.test(s)) neg = true;
  if (/\bCR\b/i.test(s)) neg = false;
  if (s.startsWith('(') && s.endsWith(')')) { neg = true; s = s.slice(1, -1); }
  s = s.replace(/\u2212/g, '-');
  if (s.endsWith('-')) { neg = true; s = s.slice(0, -1); }
  if (s.startsWith('-')) { neg = true; s = s.slice(1); } else if (s.startsWith('+')) { s = s.slice(1); }
  s = s.replace(/(?:USD|GBP|EUR|CAD|AUD|C\$|A\$|US\$|[$£€¥]|\bCR\b|\bDR\b|\s)/gi, '');
  if (!s) return null;
  if (/^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  else s = s.replace(/,/g, '');
  if (!/^\d+(?:\.\d{1,4})?$/.test(s)) return null;
  const val = Number(s);
  if (!Number.isFinite(val)) return null;
  const c = Math.round(val * 100);
  return neg && c !== 0 ? -c : c;
}

function normDate(raw, order = 'mdy') {
  const s = String(raw || '').trim().split(/[T\s]+/)[0].replace(/,/g, '');
  let m;
  if ((m = s.match(/^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})$/))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if ((m = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})$/))) {
    const a = Number(m[1]); const b = Number(m[2]);
    let yr = m[3]; if (yr.length === 2) yr = Number(yr) > 70 ? `19${yr}` : `20${yr}`;
    if (a > 12 && b <= 12) return `${yr}-${String(b).padStart(2, '0')}-${String(a).padStart(2, '0')}`;
    if (b > 12 && a <= 12) return `${yr}-${String(a).padStart(2, '0')}-${String(b).padStart(2, '0')}`;
    return order === 'dmy' ? `${yr}-${String(b).padStart(2, '0')}-${String(a).padStart(2, '0')}` : `${yr}-${String(a).padStart(2, '0')}-${String(b).padStart(2, '0')}`;
  }
  const full = String(raw || '').trim().replace(/,/g, '');
  if ((m = full.match(/^([A-Za-z]{3,})\s+(\d{1,2})\s+(\d{4})$/))) {
    const mo = MONTH_MAP[m[1].slice(0, 3).toLowerCase()];
    if (mo) return `${m[3]}-${mo}-${m[2].padStart(2, '0')}`;
  }
  return s;
}

function parseCsv(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const firstLines = clean.split(/\r?\n/).slice(0, 5);
  const delim = firstLines.some((l) => l.split(';').length > l.split(',').length) ? ';'
    : firstLines.some((l) => l.split('\t').length > l.split(',').length) ? '\t' : ',';
  const rows = []; let row = []; let field = ''; let inQ = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQ) {
      if (ch === '"') { if (clean[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === delim) { row.push(field.trim()); field = ''; }
    else if (ch === '\r') { /* ignore */ }
    else if (ch === '\n') { row.push(field.trim()); if (row.some((c) => c !== '')) rows.push(row); row = []; field = ''; }
    else field += ch;
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

const colIdx = (headers, patterns) => {
  const norm = headers.map((h) => String(h || '').toLowerCase().replace(/\s+/g, ' ').trim());
  for (const re of patterns) { const i = norm.findIndex((h) => re.test(h)); if (i !== -1) return i; }
  return -1;
};

function classifyKind(rawType, desc, grossCents) {
  const t = `${rawType || ''} ${desc || ''}`.toLowerCase();
  if (/payout|transfer\s+to\s+bank|bank\s+transfer|withdraw|sweep/.test(t)) return 'payout';
  if (/dispute|chargeback|reversal/.test(t)) return 'chargeback';
  if (/refund|return/.test(t)) return 'refund';
  if (/stripe\s*fee|platform\s*fee|subscription\s*fee|billing\s*fee/.test(t)) return 'fee_only';
  if (/adjustment|reserve|hold|correction|credit|balance\s*transfer/.test(t)) return 'adjustment';
  if (/charge|payment|sale|order|capture|invoice|express\s*checkout|website\s*payment/.test(t)) return 'sale';
  return grossCents < 0 ? 'refund' : 'sale';
}

function isAmazonV2(headers) {
  const j = headers.join(' ').toLowerCase();
  return j.includes('settlement-id') && j.includes('amount-type') && j.includes('amount-description') && j.includes('total-amount');
}

function parseAmazonV2Txs(pRows, dateOrder) {
  const h = pRows[0];
  const col = (name) => colIdx(h, [new RegExp(`^${name.replace(/-/g, '\\-')}$`)]);
  const c = {
    sid: col('settlement-id'), end: col('settlement-end-date'), dep: col('deposit-date'),
    tot: col('total-amount'), txType: col('transaction-type'), orderId: col('order-id'),
    adjId: col('adjustment-id'), amtType: col('amount-type'), amtDesc: col('amount-description'),
    amt: col('amount'), posted: col('posted-date'), postedDt: col('posted-date-time'),
  };
  const txs = []; let fallbackDate = ''; let sid = '';
  for (let r = 1; r < pRows.length; r++) {
    const row = pRows[r];
    if (!row || !row.some((x) => String(x || '').trim())) continue;
    const rSid = c.sid !== -1 ? String(row[c.sid] || '').trim() : '';
    if (rSid && !sid) sid = rSid;
    const rawTot = c.tot !== -1 ? parseCents(row[c.tot]) : null;
    const rawType = c.txType !== -1 ? String(row[c.txType] || '').trim() : '';
    const at = c.amtType !== -1 ? String(row[c.amtType] || '').trim() : '';
    const ad = c.amtDesc !== -1 ? String(row[c.amtDesc] || '').trim() : '';
    const rawAmt = c.amt !== -1 ? parseCents(row[c.amt]) : null;
    const dDep = c.dep !== -1 ? normDate(row[c.dep] || '', dateOrder) : '';
    const dEnd = c.end !== -1 ? normDate(row[c.end] || '', dateOrder) : '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(dDep)) fallbackDate = dDep;
    else if (/^\d{4}-\d{2}-\d{2}$/.test(dEnd) && !fallbackDate) fallbackDate = dEnd;
    if (rawTot != null && rawAmt == null && !rawType) {
      const pDate = /^\d{4}-\d{2}-\d{2}$/.test(dDep) ? dDep : (dEnd || fallbackDate);
      if (pDate) txs.push({ id: rSid || sid || `AMZ-PO-${r}`, date: pDate, kind: 'payout', desc: `Amazon Settlement ${rSid || sid}`.trim(), grossCents: -Math.abs(rawTot), feeCents: 0, netCents: -Math.abs(rawTot) });
      continue;
    }
    if (rawAmt == null) continue;
    const date = normDate((c.posted !== -1 && row[c.posted]) || (c.postedDt !== -1 && row[c.postedDt]) || (c.end !== -1 && row[c.end]) || fallbackDate, dateOrder) || fallbackDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const tl = rawType.toLowerCase(); const atl = at.toLowerCase(); const adl = ad.toLowerCase();
    let kind = 'adjustment'; let grossCents = rawAmt; let feeCents = 0;
    if (/refund/.test(tl)) {
      if (rawAmt < 0 && /itemfees|servicefee|advertising/.test(atl)) { kind = 'fee_only'; grossCents = 0; feeCents = rawAmt; }
      else if (rawAmt < 0 && !/withheldtax|marketplacefacilitator/.test(`${atl} ${adl}`)) kind = 'refund';
    } else if (/chargeback|guarantee|a-?to-?z/.test(tl)) {
      kind = rawAmt < 0 ? 'chargeback' : 'adjustment';
    } else if (/itemfees|servicefee|cost of advertising/.test(`${atl} ${tl}`) && !/reserve/.test(adl)) {
      if (rawAmt < 0) { kind = 'fee_only'; grossCents = 0; feeCents = rawAmt; }
    } else if (/itemprice|promotion/.test(atl) && /order/.test(tl)) {
      kind = 'sale';
    } else if (/other-transaction/.test(tl) && rawAmt < 0 && !/reserve|tax/.test(`${adl} ${atl}`)) {
      kind = 'fee_only'; grossCents = 0; feeCents = rawAmt;
    }
    txs.push({ id: (c.orderId !== -1 && row[c.orderId]) || (c.adjId !== -1 && row[c.adjId]) || `AMZ-${r}`, date, kind, desc: ad || at || rawType, grossCents, feeCents, netCents: rawAmt });
  }
  return txs;
}

export function reconcileCsvTexts({ processorText, bankText = '', box1aGrossCents = null, dateOrder = 'mdy', matchWindowDays = 5 }) {
  const pRows = parseCsv(processorText);
  if (pRows.length < 2) throw new Error('Processor CSV has fewer than 2 rows.');
  const h = pRows[0];
  let txs;
  if (isAmazonV2(h)) {
    txs = parseAmazonV2Txs(pRows, dateOrder);
  } else {
    const mDate = colIdx(h, [/^created\s*\(utc\)$/, /^created$/, /^transaction\s*date$/, /\bdate\b/]);
    const mType = colIdx(h, [/^reporting_category$/, /^type$/, /^transaction\s*type$/]);
    const mDesc = colIdx(h, [/^description$/, /^name$/, /^order$/, /^memo$/]);
    const mGross = colIdx(h, [/^gross$/, /^amount$/, /^total$/]);
    const mFee = colIdx(h, [/^fee$/, /^fees$/, /^processing\s*fee$/]);
    const mNet = colIdx(h, [/^net$/, /^net\s*amount$/]);
    const mStatus = colIdx(h, [/^status$/]);
    const mId = colIdx(h, [/^id$/, /^transaction\s*id$/]);
    if (mDate === -1 || (mGross === -1 && mNet === -1)) throw new Error('Missing Date or Gross/Amount/Net column.');

    txs = [];
    for (let r = 1; r < pRows.length; r++) {
      const c = pRows[r];
      if (mStatus !== -1 && /denied|failed|canceled|cancelled|void/i.test(c[mStatus] || '')) continue;
      const date = normDate(c[mDate] || '', dateOrder);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const rawGross = mGross !== -1 ? parseCents(c[mGross]) : null;
      const rawFee = mFee !== -1 ? (parseCents(c[mFee]) ?? 0) : 0;
      const rawNet = mNet !== -1 ? parseCents(c[mNet]) : null;
      let grossCents = rawGross ?? (rawNet != null ? rawNet + Math.abs(rawFee) : null);
      if (grossCents == null) continue;
      let feeCents = rawFee === 0 ? 0 : -Math.abs(rawFee);
      let netCents = rawNet ?? (grossCents + feeCents);
      const kind = classifyKind(mType !== -1 ? c[mType] : '', mDesc !== -1 ? c[mDesc] : '', grossCents);
      if (kind === 'payout' && grossCents > 0) { grossCents = -grossCents; netCents = -Math.abs(netCents); }
      else if (kind === 'fee_only' && grossCents < 0 && feeCents === 0) { feeCents = grossCents; grossCents = 0; }
      txs.push({ id: mId !== -1 && c[mId] ? c[mId] : `TX-${r}`, date, kind, desc: mDesc !== -1 ? c[mDesc] || '' : '', grossCents, feeCents, netCents });
    }
  }

  let gross = 0; let refunds = 0; let chargebacks = 0; let fees = 0; let adj = 0; let payouts = 0;
  const payoutRows = [];
  for (const t of txs) {
    if (t.kind === 'payout') {
      payouts += t.netCents;
      payoutRows.push({ id: t.id, date: t.date, amountCents: Math.abs(t.netCents), status: 'IN_TRANSIT', bankDate: null, lagDays: null });
      continue;
    }
    fees += t.feeCents;
    if (t.kind === 'sale') gross += t.grossCents;
    else if (t.kind === 'refund') refunds += t.grossCents < 0 ? t.grossCents : -Math.abs(t.grossCents);
    else if (t.kind === 'chargeback') chargebacks += t.grossCents < 0 ? t.grossCents : -Math.abs(t.grossCents);
    else if (t.kind === 'adjustment') adj += t.grossCents;
  }

  const expectedNet = gross + refunds + chargebacks + fees + adj;
  const reserveDelta = expectedNet + payouts;
  const conservationResidual = (gross + refunds + chargebacks + fees + adj + payouts) - reserveDelta;

  const bankDeposits = [];
  if (bankText.trim()) {
    const bRows = parseCsv(bankText);
    if (bRows.length >= 2) {
      const bh = bRows[0];
      const bd = colIdx(bh, [/^posting\s*date$/, /^transaction\s*date$/, /\bdate\b/]);
      const bc = colIdx(bh, [/^credit$/, /deposit|money\s*in/]);
      const ba = colIdx(bh, [/^amount$/]);
      for (let r = 1; r < bRows.length; r++) {
        const dt = normDate(bRows[r][bd] || '', dateOrder);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) continue;
        const amt = (bc !== -1 ? parseCents(bRows[r][bc]) : null) ?? (ba !== -1 ? parseCents(bRows[r][ba]) : null);
        if (amt != null && amt > 0) bankDeposits.push({ date: dt, amountCents: amt, matched: false });
      }
    }
  }

  for (const po of payoutRows) {
    let best = -1; let bestLag = 999;
    for (let i = 0; i < bankDeposits.length; i++) {
      const d = bankDeposits[i];
      if (d.matched || d.amountCents !== po.amountCents) continue;
      const lag = Math.round((Date.parse(`${d.date}T00:00:00Z`) - Date.parse(`${po.date}T00:00:00Z`)) / 86400000);
      if (lag >= -1 && lag <= matchWindowDays && Math.abs(lag) < Math.abs(bestLag)) { bestLag = lag; best = i; }
    }
    if (best !== -1) {
      bankDeposits[best].matched = true;
      po.status = 'MATCHED';
      po.bankDate = bankDeposits[best].date;
      po.lagDays = bestLag;
    } else if (!bankDeposits.length) {
      po.status = 'NO_BANK_CSV';
    }
  }

  const je = [];
  const push = (account, debitCents, creditCents) => { if (debitCents || creditCents) je.push({ account, debitCents, creditCents }); };
  if (gross > 0) { push('Payment Clearing Account', gross, 0); push('Sales Revenue (Gross)', 0, gross); }
  if (refunds < 0) { push('Sales Returns & Refunds', -refunds, 0); push('Payment Clearing Account', 0, -refunds); }
  if (chargebacks < 0) { push('Chargebacks & Disputes', -chargebacks, 0); push('Payment Clearing Account', 0, -chargebacks); }
  if (fees < 0) { push('Merchant Processing Fees', -fees, 0); push('Payment Clearing Account', 0, -fees); }
  if (adj > 0) { push('Payment Clearing Account', adj, 0); push('Other Adjustments', 0, adj); }
  else if (adj < 0) { push('Other Adjustments Expense', -adj, 0); push('Payment Clearing Account', 0, -adj); }
  if (payouts < 0) { push('Business Checking (Bank)', -payouts, 0); push('Payment Clearing Account', 0, -payouts); }

  const sumD = je.reduce((a, e) => a + e.debitCents, 0);
  const sumC = je.reduce((a, e) => a + e.creditCents, 0);

  return {
    grossSalesCents: gross,
    refundsCents: refunds,
    chargebacksCents: chargebacks,
    feesCents: fees,
    adjustmentsCents: adj,
    expectedNetCents: expectedNet,
    payoutsSentCents: payouts,
    reserveDeltaCents: reserveDelta,
    conservationResidualCents: conservationResidual,
    box1aGrossCents,
    box1aVarianceCents: box1aGrossCents != null ? box1aGrossCents - gross : 0,
    matchedPayouts: payoutRows.filter((p) => p.status === 'MATCHED').length,
    inTransitPayouts: payoutRows.filter((p) => p.status === 'IN_TRANSIT').length,
    unmatchedBankDeposits: bankDeposits.filter((d) => !d.matched).length,
    payoutRows,
    journalEntries: je,
    journalResidualCents: sumD - sumC,
    journalTotalDebitCents: sumD,
    journalTotalCreditCents: sumC,
  };
}

const money = (c) => `${c < 0 ? '-' : ''}$${(Math.abs(c) / 100).toFixed(2)}`;

function main() {
  const args = process.argv.slice(2);
  const flag = (k) => { const i = args.indexOf(k); return i !== -1 && args[i + 1] ? args[i + 1] : null; };
  const procPath = args.find((a, i) => !a.startsWith('--') && !['--bank', '--box1a', '--date'].includes(args[i - 1]));
  if (!procPath) {
    console.log('Usage: stripe-1099k-reconcile [--bank checking.csv] [--box1a 7990.00] [--date mdy|dmy] [--json] <processor.csv>');
    console.log('Browser GUI (4-tab CPA Excel workpaper, 0 uploads): https://localstatement.p3ngsam.com/reconcile/');
    process.exit(2);
  }
  const bankPath = flag('--bank');
  const box1a = flag('--box1a');
  const rep = reconcileCsvTexts({
    processorText: fs.readFileSync(path.resolve(procPath), 'utf8'),
    bankText: bankPath ? fs.readFileSync(path.resolve(bankPath), 'utf8') : '',
    box1aGrossCents: box1a ? parseCents(box1a) : null,
    dateOrder: flag('--date') || 'mdy',
  });
  if (args.includes('--json')) { console.log(JSON.stringify(rep, null, 2)); return; }
  console.log('\n=== 1099-K & Payout Reconciliation (Integer Cents) ===');
  console.log(`Gross Sales:        ${money(rep.grossSalesCents)}`);
  console.log(`Refunds:            ${money(rep.refundsCents)}`);
  console.log(`Chargebacks:        ${money(rep.chargebacksCents)}`);
  console.log(`Processing Fees:    ${money(rep.feesCents)}`);
  console.log(`Expected Net:       ${money(rep.expectedNetCents)}`);
  console.log(`Payouts Sent:       ${money(rep.payoutsSentCents)}`);
  console.log(`Reserve Delta:      ${money(rep.reserveDeltaCents)}`);
  console.log(`Journal Proof:      Debits=${money(rep.journalTotalDebitCents)} Credits=${money(rep.journalTotalCreditCents)} Residual=${money(rep.journalResidualCents)}`);
  if (rep.box1aGrossCents != null) console.log(`1099-K Box 1a Var:  ${money(rep.box1aVarianceCents)}`);
  console.log(`Payout Matching:    ${rep.matchedPayouts} matched, ${rep.inTransitPayouts} in-transit, ${rep.unmatchedBankDeposits} unmatched bank`);
  console.log('\nNeed a 4-tab live-formula CPA Excel workpaper? https://localstatement.p3ngsam.com/reconcile/');
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isDirect) main();
