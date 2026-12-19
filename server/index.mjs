import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInitialCatalog } from './commerce/catalog.mjs';
import { CommerceError, createStockEngine } from './commerce/stock-engine.mjs';
import { createOrderPaymentEngine } from './commerce/order-payment-engine.mjs';

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) reject(new CommerceError(413, 'PAYLOAD_TOO_LARGE', '请求体过大'));
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new CommerceError(400, 'INVALID_JSON', 'JSON 格式错误')); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(payload) });
  res.end(payload);
}

export function createCommerceServer({ secret = 'mallpulse-hmac-secret-v1' } = {}) {
  let virtualClockOffsetMs = 0;
  let catalog = createInitialCatalog();
  let stockEngine = createStockEngine(catalog.skus);
  let payEngine = createOrderPaymentEngine(stockEngine, { secret });

  const nowMs = () => Date.now() + virtualClockOffsetMs;

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const p = url.pathname;

      if (req.method === 'GET' && p === '/api/health') {
        return sendJson(res, 200, { ok: true, service: 'mallpulse-commerce', invariantHolds: stockEngine.verifyAllInvariants() });
      }
      if (req.method === 'GET' && p === '/api/skus') {
        return sendJson(res, 200, { spus: catalog.spus, skus: stockEngine.listSkus(), clockOffsetMinutes: Math.round(virtualClockOffsetMs / 60000) });
      }
      if (req.method === 'GET' && p === '/api/orders') {
        return sendJson(res, 200, { orders: stockEngine.listOrders(), callbacks: payEngine.listCallbacks(), events: payEngine.listAuditEvents() });
      }
      if (req.method === 'POST' && p === '/api/orders') {
        const body = await readBody(req);
        const buyerId = String(req.headers['x-buyer-id'] || body.buyerId || 'buyer-alice');
        const idempotencyKey = String(req.headers['idempotency-key'] || body.idempotencyKey || '');
        const result = stockEngine.createOrder({
          buyerId,
          skuId: body.skuId,
          qty: Number(body.qty ?? 1),
          idempotencyKey,
          nowMs: nowMs(),
        });
        return sendJson(res, result.idempotentReplay ? 200 : 201, result);
      }
      if (req.method === 'POST' && p === '/api/orders/sweep-expired') {
        const body = await readBody(req);
        if (typeof body.advanceMinutes === 'number' && body.advanceMinutes > 0) {
          virtualClockOffsetMs += body.advanceMinutes * 60 * 1000;
        }
        return sendJson(res, 200, { ...payEngine.sweepExpiredOrders(nowMs()), clockOffsetMinutes: Math.round(virtualClockOffsetMs / 60000) });
      }
      if (req.method === 'POST' && p === '/api/payments/callback') {
        const body = await readBody(req);
        const payload = {
          channelTxId: body.channelTxId || `CH-${body.orderId}`,
          orderId: body.orderId,
          amountCents: Number(body.amountCents),
          paidAt: body.paidAt ?? nowMs(),
        };
        const sig = body.simulateValidSignature ? payEngine.signPayload(payload) : String(req.headers['x-pay-signature'] || body.signature || '');
        const result = payEngine.handlePaymentCallback(payload, sig);
        return sendJson(res, 200, result);
      }
      if (req.method === 'POST' && p === '/api/reconcile/run') {
        const body = await readBody(req);
        let channelRows = Array.isArray(body.channelRows) ? body.channelRows : null;
        if (!channelRows) {
          channelRows = stockEngine.listOrders()
            .filter((o) => o.status === 'PAID' || (body.includePendingDrop && o.status === 'PENDING_PAY'))
            .map((o) => ({
              channelTxId: o.channelTxId || `CH-DROP-${o.orderId}`,
              orderId: o.orderId,
              amountCents: o.amountCents,
              status: 'SUCCESS',
            }));
        }
        const report = payEngine.reconcileLedger(channelRows, { autoHeal: Boolean(body.autoHeal) });
        return sendJson(res, 200, { report, orders: stockEngine.listOrders(), skus: stockEngine.listSkus() });
      }
      if (req.method === 'POST' && p === '/api/stress/flash-sale') {
        const body = await readBody(req);
        const concurrency = Math.min(200, Math.max(10, Number(body.concurrency || 50)));
        const stockCap = 10;
        const simEngine = createStockEngine([
          { skuId: 'SKU-STRESS', title: '大促限量压测 SKU', priceCents: 199900, initialQty: stockCap, availableQty: stockCap, lockedQty: 0, soldQty: 0, version: 1, limitPerUser: 1 },
        ]);
        const outcomes = await Promise.all(
          Array.from({ length: concurrency }, (_, i) => Promise.resolve().then(() => {
            try {
              simEngine.createOrder({ buyerId: `stress-${i}`, skuId: 'SKU-STRESS', qty: 1, idempotencyKey: `stress-${i}`, nowMs: nowMs() });
              return 'LOCKED';
            } catch (err) {
              return err.code || 'ERROR';
            }
          })),
        );
        const lockedCount = outcomes.filter((x) => x === 'LOCKED').length;
        const oosCount = outcomes.filter((x) => x === 'OUT_OF_STOCK').length;
        const finalSku = simEngine.getSku('SKU-STRESS');
        return sendJson(res, 200, {
          concurrency,
          stockCap,
          lockedCount,
          oosCount,
          oversoldCount: Math.max(0, lockedCount - stockCap),
          finalAvailable: finalSku.availableQty,
          finalLocked: finalSku.lockedQty,
          invariantHolds: simEngine.verifyAllInvariants(),
        });
      }
      if (req.method === 'POST' && p === '/api/demo/reset') {
        virtualClockOffsetMs = 0;
        catalog = createInitialCatalog();
        stockEngine = createStockEngine(catalog.skus);
        payEngine = createOrderPaymentEngine(stockEngine, { secret });
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'GET' && !p.startsWith('/api/')) {
        const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
        const full = path.resolve(WEB_DIR, rel);
        if (full.startsWith(WEB_DIR) && fs.existsSync(full) && fs.statSync(full).isFile()) {
          const ext = path.extname(full);
          res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
          return fs.createReadStream(full).pipe(res);
        }
      }
      return sendJson(res, 404, { code: 'NOT_FOUND', message: `未找到路径：${p}` });
    } catch (err) {
      if (err instanceof CommerceError) {
        return sendJson(res, err.status, { code: err.code, message: err.message });
      }
      return sendJson(res, 500, { code: 'INTERNAL_ERROR', message: err?.message || '服务内部错误' });
    }
  });

  return { server, stockEngine, payEngine };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const { server } = createCommerceServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`MallPulse Commerce Console listening on http://127.0.0.1:${port}`);
  });
}
