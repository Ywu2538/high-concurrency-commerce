import test from 'node:test';
import assert from 'node:assert/strict';
import { createStockEngine } from '../server/commerce/stock-engine.mjs';
import { createOrderPaymentEngine } from '../server/commerce/order-payment-engine.mjs';

test('50 concurrent buyers racing for 10 SKU units yields zero oversell and exact conservation', async () => {
  const engine = createStockEngine([
    { skuId: 'SKU-50', title: 'Flash GPU', priceCents: 499900, initialQty: 10, availableQty: 10, lockedQty: 0, soldQty: 0, version: 1, limitPerUser: 1 },
  ]);
  const res = await Promise.all(
    Array.from({ length: 50 }, (_, i) => Promise.resolve().then(() => {
      try {
        return { ok: true, out: engine.createOrder({ buyerId: `u-${i}`, skuId: 'SKU-50', qty: 1, idempotencyKey: `k-${i}`, nowMs: 1000 }) };
      } catch (e) {
        return { ok: false, code: e.code, status: e.status };
      }
    })),
  );
  assert.equal(res.filter((r) => r.ok).length, 10);
  assert.equal(res.filter((r) => !r.ok && r.code === 'OUT_OF_STOCK' && r.status === 409).length, 40);
  const sku = engine.getSku('SKU-50');
  assert.equal(sku.availableQty, 0);
  assert.equal(sku.lockedQty, 10);
  assert.equal(engine.verifyAllInvariants(), true);
});

test('Idempotency-Key deduplicates retries, rejects tampered payload, and timeout sweep releases stock', () => {
  const engine = createStockEngine([
    { skuId: 'SKU-IDEM', title: 'Watch', priceCents: 89900, initialQty: 4, availableQty: 4, lockedQty: 0, soldQty: 0, version: 1, limitPerUser: 2 },
  ]);
  const pay = createOrderPaymentEngine(engine, { secret: 'sec-test' });
  const a = engine.createOrder({ buyerId: 'u1', skuId: 'SKU-IDEM', qty: 1, idempotencyKey: 'same-key', nowMs: 10_000, ttlMs: 900_000 });
  const b = engine.createOrder({ buyerId: 'u1', skuId: 'SKU-IDEM', qty: 1, idempotencyKey: 'same-key', nowMs: 12_000, ttlMs: 900_000 });
  assert.equal(a.order.orderId, b.order.orderId);
  assert.equal(b.idempotentReplay, true);
  assert.equal(engine.getSku('SKU-IDEM').lockedQty, 1);

  assert.throws(
    () => engine.createOrder({ buyerId: 'u1', skuId: 'SKU-IDEM', qty: 2, idempotencyKey: 'same-key', nowMs: 13_000 }),
    (err) => err.status === 409 && err.code === 'IDEMPOTENCY_CONFLICT',
  );

  const swept = pay.sweepExpiredOrders(10_000 + 900_001);
  assert.deepEqual(swept.closedOrderIds, [a.order.orderId]);
  assert.equal(engine.getOrder(a.order.orderId).status, 'CLOSED_TIMEOUT');
  assert.equal(engine.getSku('SKU-IDEM').availableQty, 4);
  assert.equal(engine.getSku('SKU-IDEM').lockedQty, 0);
});

test('forged payment HMAC returns 401 INVALID_SIGNATURE and duplicate channelTxId is idempotent', () => {
  const engine = createStockEngine([
    { skuId: 'SKU-SIG', title: 'Mouse', priceCents: 19900, initialQty: 3, availableQty: 3, lockedQty: 0, soldQty: 0, version: 1, limitPerUser: 2 },
  ]);
  const pay = createOrderPaymentEngine(engine, { secret: 'sec-test' });
  const { order } = engine.createOrder({ buyerId: 'u2', skuId: 'SKU-SIG', qty: 1, idempotencyKey: 'sig-1', nowMs: 1000 });
  const payload = { channelTxId: 'TX-SIG-1', orderId: order.orderId, amountCents: order.amountCents, paidAt: 1500 };

  assert.throws(
    () => pay.handlePaymentCallback(payload, 'sha256=badbadbad'),
    (err) => err.status === 401 && err.code === 'INVALID_SIGNATURE',
  );
  const sig = pay.signPayload(payload);
  const r1 = pay.handlePaymentCallback(payload, sig);
  const r2 = pay.handlePaymentCallback(payload, sig);
  assert.equal(r1.duplicate, false);
  assert.equal(r2.duplicate, true);
  assert.equal(engine.getSku('SKU-SIG').soldQty, 1);
});
