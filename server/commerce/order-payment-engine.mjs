import crypto from 'node:crypto';
import { CommerceError } from './stock-engine.mjs';

export function createOrderPaymentEngine(stockEngine, { secret = 'mallpulse-hmac-secret-v1' } = {}) {
  const callbacksByTxId = new Map();
  const auditEvents = [];

  function canonicalPayload(payload) {
    return `${payload.channelTxId}|${payload.orderId}|${payload.amountCents}|${payload.paidAt ?? ''}`;
  }

  function signPayload(payload) {
    const digest = crypto.createHmac('sha256', secret).update(canonicalPayload(payload)).digest('hex');
    return `sha256=${digest}`;
  }

  function verifySignature(payload, provided) {
    if (typeof provided !== 'string' || !provided.startsWith('sha256=')) return false;
    const expected = signPayload(payload);
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(provided, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  function sweepExpiredOrders(nowMs = Date.now()) {
    const closedOrderIds = [];
    for (const order of stockEngine.listOrders()) {
      if (order.status === 'PENDING_PAY' && nowMs >= order.expireAt) {
        stockEngine.releaseStock(order.skuId, order.qty);
        stockEngine.updateOrderInternal(order.orderId, { status: 'CLOSED_TIMEOUT', closedAt: nowMs });
        closedOrderIds.push(order.orderId);
        auditEvents.unshift({
          at: nowMs,
          type: 'ORDER_CLOSED_TIMEOUT',
          detail: `${order.orderId} 超时未支付自动关单，归还 ${order.skuId} x${order.qty} 至可售库存`,
        });
      }
    }
    return { closedOrderIds, skus: stockEngine.listSkus() };
  }

  function handlePaymentCallback(payload, signature, { skipSignature = false } = {}) {
    if (!payload || !payload.channelTxId || !payload.orderId) {
      throw new CommerceError(400, 'INVALID_CALLBACK_PAYLOAD', '支付回调缺少 channelTxId 或 orderId');
    }
    if (!skipSignature && !verifySignature(payload, signature)) {
      auditEvents.unshift({
        at: Date.now(),
        type: 'INVALID_SIGNATURE',
        detail: `拦截伪造支付回调 ${payload.channelTxId}（订单 ${payload.orderId}）`,
      });
      throw new CommerceError(401, 'INVALID_SIGNATURE', '支付回调 HMAC-SHA256 签名校验失败');
    }

    if (callbacksByTxId.has(payload.channelTxId)) {
      const prev = callbacksByTxId.get(payload.channelTxId);
      return { duplicate: true, order: stockEngine.getOrder(prev.orderId), callback: prev };
    }

    const order = stockEngine.getOrder(payload.orderId);
    if (order.amountCents !== payload.amountCents) {
      throw new CommerceError(409, 'AMOUNT_MISMATCH', `回调金额 ${payload.amountCents} 与订单实付 ${order.amountCents} 不符`);
    }
    if (order.status === 'CLOSED_TIMEOUT') {
      throw new CommerceError(409, 'ORDER_ALREADY_CLOSED', '订单已超时关单，请转人工或原路退款通道处理');
    }
    if (order.status !== 'PENDING_PAY') {
      throw new CommerceError(409, 'INVALID_ORDER_STATE', `当前订单状态 ${order.status} 不允许重复入账`);
    }

    stockEngine.confirmSold(order.skuId, order.qty);
    const updated = stockEngine.updateOrderInternal(order.orderId, {
      status: 'PAID',
      paidAt: payload.paidAt ?? Date.now(),
      channelTxId: payload.channelTxId,
    });
    const record = {
      channelTxId: payload.channelTxId,
      orderId: order.orderId,
      amountCents: payload.amountCents,
      paidAt: updated.paidAt,
    };
    callbacksByTxId.set(payload.channelTxId, record);
    auditEvents.unshift({
      at: updated.paidAt,
      type: 'PAYMENT_CONFIRMED',
      detail: `${order.orderId} 验签入账成功（${payload.channelTxId}），locked -> sold 转换完成`,
    });
    return { duplicate: false, order: updated, callback: record };
  }

  function reconcileLedger(channelRows = [], { autoHeal = false } = {}) {
    let matchedCount = 0;
    let healedCount = 0;
    const diffs = [];

    for (const row of channelRows) {
      if (row.status && row.status !== 'SUCCESS') continue;
      let order = null;
      try {
        order = stockEngine.getOrder(row.orderId);
      } catch {
        diffs.push({
          type: 'DUPLICATE_OR_UNKNOWN',
          channelTxId: row.channelTxId,
          orderId: row.orderId,
          reason: '渠道存在成功扣款流水，但本地无对应订单',
        });
        continue;
      }

      if (order.amountCents !== row.amountCents) {
        diffs.push({
          type: 'AMOUNT_MISMATCH',
          channelTxId: row.channelTxId,
          orderId: row.orderId,
          reason: `渠道实付 ${row.amountCents} 分与本地订单 ${order.amountCents} 分不一致`,
        });
        continue;
      }

      if (order.status === 'PAID') {
        matchedCount += 1;
        continue;
      }

      if (order.status === 'PENDING_PAY') {
        if (autoHeal) {
          handlePaymentCallback(
            { channelTxId: row.channelTxId, orderId: row.orderId, amountCents: row.amountCents, paidAt: row.paidAt ?? Date.now() },
            '',
            { skipSignature: true },
          );
          healedCount += 1;
          matchedCount += 1;
        } else {
          diffs.push({
            type: 'MISSING_LOCAL_PAID',
            channelTxId: row.channelTxId,
            orderId: row.orderId,
            reason: '渠道已扣款成功，但本地因回调丢失仍处于 PENDING_PAY（单边掉单）',
          });
        }
        continue;
      }

      diffs.push({
        type: 'DUPLICATE_OR_UNKNOWN',
        channelTxId: row.channelTxId,
        orderId: row.orderId,
        reason: `渠道已扣款但本地订单已处于终态 ${order.status}，需触发原路退款`,
      });
    }

    return {
      totalChannelRows: channelRows.length,
      matchedCount,
      healedCount,
      diffCount: diffs.length,
      balanced: diffs.length === 0,
      diffs,
    };
  }

  function listCallbacks() {
    return Array.from(callbacksByTxId.values()).reverse();
  }

  function listAuditEvents() {
    return auditEvents.slice(0, 30);
  }

  return {
    signPayload,
    verifySignature,
    sweepExpiredOrders,
    handlePaymentCallback,
    reconcileLedger,
    listCallbacks,
    listAuditEvents,
  };
}
