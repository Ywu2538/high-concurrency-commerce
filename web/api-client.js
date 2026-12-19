let buyerId = 'buyer-alice';

export function setCurrentBuyer(id) {
  buyerId = id;
}

async function request(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      'X-Buyer-Id': buyerId,
      ...(opts.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = data.code || 'HTTP_ERROR';
    throw err;
  }
  return data;
}

export const fetchSkus = () => request('/api/skus');
export const fetchOrders = () => request('/api/orders');

export const createOrder = (skuId, qty = 1, idempotencyKey = `idem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`) =>
  request('/api/orders', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify({ skuId, qty }),
  });

export const sweepExpired = (advanceMinutes = 16) =>
  request('/api/orders/sweep-expired', {
    method: 'POST',
    body: JSON.stringify({ advanceMinutes }),
  });

export const sendPaymentCallback = ({ orderId, amountCents, channelTxId, simulateValidSignature = true, signature = '' }) =>
  request('/api/payments/callback', {
    method: 'POST',
    headers: signature ? { 'X-Pay-Signature': signature } : {},
    body: JSON.stringify({ orderId, amountCents, channelTxId, simulateValidSignature }),
  });

export const runReconcile = ({ includePendingDrop = true, autoHeal = false } = {}) =>
  request('/api/reconcile/run', {
    method: 'POST',
    body: JSON.stringify({ includePendingDrop, autoHeal }),
  });

export const runFlashSaleStress = (concurrency = 50) =>
  request('/api/stress/flash-sale', {
    method: 'POST',
    body: JSON.stringify({ concurrency }),
  });

export const resetDemo = () => request('/api/demo/reset', { method: 'POST', body: '{}' });
