export class CommerceError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function createStockEngine(initialSkus) {
  const skus = new Map();
  for (const s of initialSkus) {
    skus.set(s.skuId, { ...s });
  }
  const orders = new Map();
  const idempotencyIndex = new Map();
  let orderSeq = 1000;

  function assertInvariant(sku) {
    if (
      sku.availableQty < 0 ||
      sku.lockedQty < 0 ||
      sku.soldQty < 0 ||
      sku.availableQty + sku.lockedQty + sku.soldQty !== sku.initialQty
    ) {
      throw new CommerceError(500, 'INVARIANT_BROKEN', `SKU ${sku.skuId} 库存守恒被破坏`);
    }
  }

  function getSku(skuId) {
    const sku = skus.get(skuId);
    if (!sku) throw new CommerceError(404, 'SKU_NOT_FOUND', `SKU 不存在：${skuId}`);
    return { ...sku };
  }

  function listSkus() {
    return Array.from(skus.values()).map((s) => ({ ...s }));
  }

  function listOrders() {
    return Array.from(orders.values()).map((o) => ({ ...o })).reverse();
  }

  function getOrder(orderId) {
    const order = orders.get(orderId);
    if (!order) throw new CommerceError(404, 'ORDER_NOT_FOUND', `订单不存在：${orderId}`);
    return { ...order };
  }

  function updateOrderInternal(orderId, patch) {
    const cur = orders.get(orderId);
    if (!cur) throw new CommerceError(404, 'ORDER_NOT_FOUND', `订单不存在：${orderId}`);
    Object.assign(cur, patch);
    return { ...cur };
  }

  function reserveStock(skuId, qty) {
    const sku = skus.get(skuId);
    if (!sku) throw new CommerceError(404, 'SKU_NOT_FOUND', `SKU 不存在：${skuId}`);
    if (!Number.isInteger(qty) || qty <= 0) {
      throw new CommerceError(400, 'INVALID_QTY', '购买数量必须为正整数');
    }
    if (sku.availableQty < qty) {
      throw new CommerceError(409, 'OUT_OF_STOCK', `库存不足：SKU ${skuId} 仅剩 ${sku.availableQty} 件`);
    }
    sku.availableQty -= qty;
    sku.lockedQty += qty;
    sku.version += 1;
    assertInvariant(sku);
    return { ...sku };
  }

  function releaseStock(skuId, qty) {
    const sku = skus.get(skuId);
    if (!sku) throw new CommerceError(404, 'SKU_NOT_FOUND', `SKU 不存在：${skuId}`);
    if (sku.lockedQty < qty) {
      throw new CommerceError(409, 'INVALID_LOCK_RELEASE', `释放量超过已锁库存：${skuId}`);
    }
    sku.lockedQty -= qty;
    sku.availableQty += qty;
    sku.version += 1;
    assertInvariant(sku);
    return { ...sku };
  }

  function confirmSold(skuId, qty) {
    const sku = skus.get(skuId);
    if (!sku) throw new CommerceError(404, 'SKU_NOT_FOUND', `SKU 不存在：${skuId}`);
    if (sku.lockedQty < qty) {
      throw new CommerceError(409, 'INVALID_CONFIRM_SOLD', `成交量超过已锁库存：${skuId}`);
    }
    sku.lockedQty -= qty;
    sku.soldQty += qty;
    sku.version += 1;
    assertInvariant(sku);
    return { ...sku };
  }

  function activeBuyerQty(buyerId, skuId) {
    let total = 0;
    for (const o of orders.values()) {
      if (o.buyerId === buyerId && o.skuId === skuId && (o.status === 'PENDING_PAY' || o.status === 'PAID')) {
        total += o.qty;
      }
    }
    return total;
  }

  function createOrder({ buyerId = 'buyer-demo', skuId, qty = 1, idempotencyKey, nowMs = Date.now(), ttlMs = 15 * 60 * 1000 }) {
    if (!idempotencyKey || typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) {
      throw new CommerceError(400, 'MISSING_IDEMPOTENCY_KEY', '下单请求必须提供 Idempotency-Key');
    }
    const cleanKey = idempotencyKey.trim();
    const fingerprint = `${buyerId}|${skuId}|${qty}`;
    const existing = idempotencyIndex.get(cleanKey);
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        throw new CommerceError(409, 'IDEMPOTENCY_CONFLICT', '相同 Idempotency-Key 不可用于不同商品或数量');
      }
      return { order: getOrder(existing.orderId), sku: getSku(skuId), idempotentReplay: true };
    }

    const sku = skus.get(skuId);
    if (!sku) throw new CommerceError(404, 'SKU_NOT_FOUND', `SKU 不存在：${skuId}`);
    if (!Number.isInteger(qty) || qty <= 0) {
      throw new CommerceError(400, 'INVALID_QTY', '购买数量必须为正整数');
    }
    if (activeBuyerQty(buyerId, skuId) + qty > sku.limitPerUser) {
      throw new CommerceError(409, 'LIMIT_EXCEEDED', `每人限购 ${sku.limitPerUser} 件，当前已占额度超限`);
    }

    const updatedSku = reserveStock(skuId, qty);
    orderSeq += 1;
    const orderId = `ORD-${orderSeq}`;
    const order = {
      orderId,
      buyerId,
      skuId,
      skuTitle: sku.title,
      specLabel: sku.specLabel ?? '',
      qty,
      amountCents: sku.priceCents * qty,
      status: 'PENDING_PAY',
      idempotencyKey: cleanKey,
      createdAt: nowMs,
      expireAt: nowMs + ttlMs,
      paidAt: null,
      channelTxId: null,
    };
    orders.set(orderId, order);
    idempotencyIndex.set(cleanKey, { fingerprint, orderId });
    return { order: { ...order }, sku: updatedSku, idempotentReplay: false };
  }

  function verifyAllInvariants() {
    for (const sku of skus.values()) assertInvariant(sku);
    return true;
  }

  return {
    getSku,
    listSkus,
    getOrder,
    listOrders,
    updateOrderInternal,
    reserveStock,
    releaseStock,
    confirmSold,
    createOrder,
    verifyAllInvariants,
  };
}
