import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStockEngine } from '../server/commerce/stock-engine.mjs';
import { createOrderPaymentEngine } from '../server/commerce/order-payment-engine.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const scenarios = JSON.parse(fs.readFileSync(path.join(DIR, 'reconcile-scenarios.json'), 'utf8'));

function runScenario(sc) {
  const engine = createStockEngine([
    { skuId: 'SKU-E', title: 'Eval Item', priceCents: 10000, initialQty: 10, availableQty: 10, lockedQty: 0, soldQty: 0, version: 1, limitPerUser: 2 },
  ]);
  const pay = createOrderPaymentEngine(engine, { secret: 'eval-secret' });

  switch (sc.kind) {
    case 'pay_ok': {
      const { order } = engine.createOrder({ buyerId: 'b1', skuId: 'SKU-E', qty: 1, idempotencyKey: 'e1', nowMs: 1000 });
      const p = { channelTxId: 'T1', orderId: order.orderId, amountCents: 10000, paidAt: 1100 };
      pay.handlePaymentCallback(p, pay.signPayload(p));
      return engine.getOrder(order.orderId).status;
    }
    case 'idem_replay': {
      const a = engine.createOrder({ buyerId: 'b1', skuId: 'SKU-E', qty: 1, idempotencyKey: 'e2', nowMs: 1000 });
      const b = engine.createOrder({ buyerId: 'b1', skuId: 'SKU-E', qty: 1, idempotencyKey: 'e2', nowMs: 1200 });
      return a.order.orderId === b.order.orderId && b.idempotentReplay ? 'REPLAY_OK' : 'FAIL';
    }
    case 'idem_conflict': {
      engine.createOrder({ buyerId: 'b1', skuId: 'SKU-E', qty: 1, idempotencyKey: 'e3', nowMs: 1000 });
      try { engine.createOrder({ buyerId: 'b1', skuId: 'SKU-E', qty: 2, idempotencyKey: 'e3', nowMs: 1100 }); return 'NONE'; } catch (e) { return e.code; }
    }
    case 'limit_exceeded': {
      engine.createOrder({ buyerId: 'b1', skuId: 'SKU-E', qty: 2, idempotencyKey: 'e4a', nowMs: 1000 });
      try { engine.createOrder({ buyerId: 'b1', skuId: 'SKU-E', qty: 1, idempotencyKey: 'e4b', nowMs: 1100 }); return 'NONE'; } catch (e) { return e.code; }
    }
    case 'stress_50': {
      let ok = 0; let oos = 0;
      for (let i = 0; i < 50; i += 1) {
        try { engine.createOrder({ buyerId: `u${i}`, skuId: 'SKU-E', qty: 1, idempotencyKey: `s${i}`, nowMs: 1000 }); ok += 1; } catch (e) { if (e.code === 'OUT_OF_STOCK') oos += 1; }
      }
      return ok === 10 && oos === 40 && engine.verifyAllInvariants() ? 'ZERO_OVERSELL' : 'FAIL';
    }
    case 'sweep_early': {
      const { order } = engine.createOrder({ buyerId: 'b1', skuId: 'SKU-E', qty: 1, idempotencyKey: 'e6', nowMs: 1000, ttlMs: 900_000 });
      pay.sweepExpiredOrders(1000 + 300_000);
      return engine.getOrder(order.orderId).status === 'PENDING_PAY' ? 'STILL_PENDING' : 'FAIL';
    }
    case 'sweep_expired': {
      const { order } = engine.createOrder({ buyerId: 'b1', skuId: 'SKU-E', qty: 2, idempotencyKey: 'e7', nowMs: 1000, ttlMs: 900_000 });
      pay.sweepExpiredOrders(1000 + 900_001);
      return engine.getOrder(order.orderId).status === 'CLOSED_TIMEOUT' && engine.getSku('SKU-E').availableQty === 10 ? 'CLOSED_TIMEOUT' : 'FAIL';
    }
    case 'forged_sig': {
      const { order } = engine.createOrder({ buyerId: 'b1', skuId: 'SKU-E', qty: 1, idempotencyKey: 'e8', nowMs: 1000 });
      try { pay.handlePaymentCallback({ channelTxId: 'T8', orderId: order.orderId, amountCents: 10000, paidAt: 1200 }, 'sha256=fake'); return 'NONE'; } catch (e) { return e.code; }
    }
    case 'dup_callback': {
      const { order } = engine.createOrder({ buyerId: 'b1', skuId: 'SKU-E', qty: 1, idempotencyKey: 'e9', nowMs: 1000 });
      const p = { channelTxId: 'T9', orderId: order.orderId, amountCents: 10000, paidAt: 1200 };
      const sig = pay.signPayload(p);
      pay.handlePaymentCallback(p, sig);
      const dup = pay.handlePaymentCallback(p, sig);
      return dup.duplicate && engine.getSku('SKU-E').soldQty === 1 ? 'DUPLICATE_IGNORED' : 'FAIL';
    }
    case 'late_pay_closed': {
      const { order } = engine.createOrder({ buyerId: 'b1', skuId: 'SKU-E', qty: 1, idempotencyKey: 'e10', nowMs: 1000, ttlMs: 1000 });
      pay.sweepExpiredOrders(3000);
      const p = { channelTxId: 'T10', orderId: order.orderId, amountCents: 10000, paidAt: 3500 };
      try { pay.handlePaymentCallback(p, pay.signPayload(p)); return 'NONE'; } catch (e) { return e.code; }
    }
    case 'reconcile_heal': {
      const { order } = engine.createOrder({ buyerId: 'b1', skuId: 'SKU-E', qty: 1, idempotencyKey: 'e11', nowMs: 1000 });
      const r1 = pay.reconcileLedger([{ channelTxId: 'T11', orderId: order.orderId, amountCents: 10000, status: 'SUCCESS' }]);
      const r2 = pay.reconcileLedger([{ channelTxId: 'T11', orderId: order.orderId, amountCents: 10000, status: 'SUCCESS' }], { autoHeal: true });
      return r1.diffs[0]?.type === 'MISSING_LOCAL_PAID' && r2.healedCount === 1 && engine.getOrder(order.orderId).status === 'PAID' ? 'HEALED' : 'FAIL';
    }
    case 'reconcile_mismatch': {
      const { order } = engine.createOrder({ buyerId: 'b1', skuId: 'SKU-E', qty: 1, idempotencyKey: 'e12', nowMs: 1000 });
      const r = pay.reconcileLedger([{ channelTxId: 'T12', orderId: order.orderId, amountCents: 9999, status: 'SUCCESS' }]);
      return r.diffs[0]?.type || 'NONE';
    }
    default:
      return 'UNKNOWN';
  }
}

let passed = 0;
for (const sc of scenarios) {
  const actual = runScenario(sc);
  const ok = actual === sc.expected;
  if (ok) passed += 1;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${sc.id} ${sc.name} (expected=${sc.expected}, actual=${actual})`);
}
const pct = Math.round((passed / scenarios.length) * 100);
console.log(`Eval accuracy: ${passed}/${scenarios.length} (${pct}%)`);
if (passed !== scenarios.length) process.exit(1);
