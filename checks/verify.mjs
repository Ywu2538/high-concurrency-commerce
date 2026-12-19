#!/usr/bin/env node
/**
 * SuperUnknown Course Pipeline Black-Box Auto-Grader
 * Course #5: high-concurrency-commerce (MallPulse Flash-Sale, Stock Lock & Payment Reconciliation)
 * Zero external dependencies — runs cleanly on Node 22+ locally and in GitHub Actions / Gitee Go.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_PATH = path.join(ROOT, 'checks', 'manifest.json');
const SELF_PATH = path.join(ROOT, 'checks', 'verify.mjs');

function fail(mod, step, file, reason) {
  const msg = `::error file=${file},title=SU_FAIL|${mod}|step=${step}|ts::${reason}`;
  console.error(msg);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### ❌ ${mod} (step ${step})\n- File: \`${file}\`\n- Reason: ${reason}\n\n`,
    );
  }
  process.exit(1);
}

function readText(rel) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return '';
  return fs.readFileSync(p, 'utf8');
}

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function assertFileKeywords(mod, step, rel, minLen, patterns) {
  const txt = readText(rel);
  if (txt.trim().length < minLen) {
    fail(mod, step, rel, `${rel} 内容过短（当前 ${txt.trim().length} 字符，需至少 ${minLen} 字符并移除 TODO 占位）`);
  }
  if (/TODO_STARTER_PLACEHOLDER/.test(txt)) {
    fail(mod, step, rel, `${rel} 仍包含初始 TODO 占位符，请完成实际内容`);
  }
  for (const [regex, hint] of patterns) {
    if (!regex.test(txt)) {
      fail(mod, step, rel, `${rel} 缺少关键规范：${hint}`);
    }
  }
}

function checkIntegrity() {
  if (!fs.existsSync(MANIFEST_PATH)) fail('integrity', 0, 'checks/manifest.json', 'Missing checks/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const actual = crypto.createHash('sha256').update(fs.readFileSync(SELF_PATH)).digest('hex');
  if (actual !== manifest.verifySha256) {
    fail('integrity', 0, 'checks/verify.mjs', `verify.mjs SHA-256 mismatch (expected ${manifest.verifySha256}, got ${actual})`);
  }
  console.log(`[PASS] integrity checks/verify.mjs sha256=${actual.slice(0, 12)}...`);
}

function httpJson(port, method, urlPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(raw); } catch { json = null; }
          resolve({ status: res.statusCode, headers: res.headers, raw, json });
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function importFresh(rel) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) throw new Error(`Missing ${rel}`);
  return import(`${pathToFileURL(full).href}?t=${Date.now()}-${Math.random()}`);
}

const MODULES = {
  'commerce-prd': [
    async () => {
      assertFileKeywords('commerce-prd', 1, 'docs/prd.md', 420, [
        [/SPU/i, 'SPU 商品主档定义'],
        [/SKU/i, 'SKU 规格与库存维度'],
        [/available/i, '可售库存 available 字段'],
        [/locked/i, '预占锁定库存 locked 字段'],
        [/sold/i, '已售库存 sold 字段'],
      ]);
    },
    async () => {
      assertFileKeywords('commerce-prd', 2, 'docs/prd.md', 620, [
        [/PENDING_PAY/, '待支付状态 PENDING_PAY'],
        [/PAID/, '已支付状态 PAID'],
        [/CLOSED_TIMEOUT/, '超时自动关单状态 CLOSED_TIMEOUT'],
        [/REFUNDED/, '已退款状态 REFUNDED'],
        [/超时|TTL|15\s*分钟/, '订单超时自动关单释放库存规则'],
      ]);
    },
    async () => {
      assertFileKeywords('commerce-prd', 3, 'docs/prd.md', 820, [
        [/OUT_OF_STOCK|超卖/, '零超卖防线与 409 OUT_OF_STOCK'],
        [/Idempotency-Key|幂等/, '下单与支付回调幂等键约束'],
        [/HMAC|验签|签名/, '支付回调 HMAC 签名防伪造'],
        [/对账|单边账|掉单/, '日终渠道对账与掉单平账指标'],
      ]);
    },
  ],

  'commerce-ui-design': [
    async () => {
      assertFileKeywords('commerce-ui-design', 1, 'docs/frontend-design.md', 380, [
        [/秒杀|下单台/, '秒杀商城与下单台视图'],
        [/订单|关单/, '订单状态机与超时关单视图'],
        [/对账|渠道/, '支付回调与日终对账视图'],
        [/浅色|Light|B 端|电商/, '清爽浅色电商交易中台视觉规范'],
      ]);
    },
    async () => {
      assertFileKeywords('commerce-ui-design', 2, 'docs/ui-states.md', 360, [
        [/PENDING_PAY|待支付/, '待支付锁库态 UI 反馈'],
        [/OUT_OF_STOCK|409/, '超卖抢光拦截态展示'],
        [/CLOSED_TIMEOUT|超时/, '超时关单与库存释放反馈'],
        [/幂等|Idempotency|防重/, '下单与支付按钮防重复点击锁定规则'],
      ]);
    },
    async () => {
      assertFileKeywords('commerce-ui-design', 3, 'docs/frontend-design.md', 540, [
        [/50\s*并发|压测/, '50 并发抢购压测可视化区域说明'],
        [/innerHTML|textContent|XSS/, '严禁 innerHTML 拼接防 XSS 规范'],
      ]);
    },
  ],

  'commerce-contract-er': [
    async () => {
      assertFileKeywords('commerce-contract-er', 1, 'docs/backend-arch.md', 380, [
        [/中间件|幂等/, '入口路由与幂等中间件层'],
        [/库存|Stock/, '原子库存预占与守恒纯函数层'],
        [/对账|支付/, '支付回调验签与对账编排层'],
        [/单向依赖|分层/, '分层单向依赖边界'],
      ]);
    },
    async () => {
      assertFileKeywords('commerce-contract-er', 2, 'docs/openapi.yaml', 500, [
        [/openapi:\s*["']?3\.1/, 'openapi 3.1 版本头'],
        [/\/api\/skus/, 'GET /api/skus 接口'],
        [/\/api\/orders/, 'POST /api/orders 幂等下单接口'],
        [/\/api\/orders\/sweep-expired/, 'POST /api/orders/sweep-expired 超时扫单接口'],
        [/\/api\/payments\/callback/, 'POST /api/payments/callback 签名回调接口'],
        [/\/api\/reconcile\/run/, 'POST /api/reconcile/run 对账接口'],
        [/Idempotency-Key/, 'Idempotency-Key 请求头'],
        [/X-Pay-Signature/, 'X-Pay-Signature 支付验签头'],
      ]);
    },
    async () => {
      assertFileKeywords('commerce-contract-er', 3, 'db/schema.sql', 520, [
        [/CREATE TABLE.*spu_products/i, 'spu_products 商品主表'],
        [/CREATE TABLE.*sku_inventory/i, 'sku_inventory 库存表'],
        [/CHECK\s*\([^)]*available_qty\s*>=\s*0/i, 'CHECK (available_qty >= 0) 数据库防超卖硬约束'],
        [/version/i, '乐观锁 version 列'],
        [/CREATE TABLE.*trade_orders/i, 'trade_orders 订单表'],
        [/idempotency_key/i, 'trade_orders 唯一幂等键列'],
        [/CREATE TABLE.*payment_callbacks/i, 'payment_callbacks 支付回调流水表'],
        [/CREATE TABLE.*reconcile_diffs/i, 'reconcile_diffs 对账差异表'],
      ]);
    },
  ],

  'commerce-be-bootstrap': [
    async () => {
      assertFileKeywords('commerce-be-bootstrap', 1, 'docker-compose.yml', 280, [
        [/postgres:17/, 'PostgreSQL 17 数据库容器'],
        [/redis:7/, 'Redis 7 缓存与限流容器'],
        [/healthcheck/i, '容器 healthcheck 探针'],
      ]);
    },
    async () => {
      let mod;
      try { mod = await importFresh('server/commerce/catalog.mjs'); } catch (e) {
        fail('commerce-be-bootstrap', 2, 'server/commerce/catalog.mjs', `模块加载失败：${e.message}`);
      }
      if (typeof mod.createInitialCatalog !== 'function') {
        fail('commerce-be-bootstrap', 2, 'server/commerce/catalog.mjs', '必须导出 createInitialCatalog() 函数');
      }
      const catalog = mod.createInitialCatalog();
      if (!Array.isArray(catalog.spus) || catalog.spus.length < 3 || !Array.isArray(catalog.skus) || catalog.skus.length < 4) {
        fail('commerce-be-bootstrap', 2, 'server/commerce/catalog.mjs', '需至少包含 3 个 SPU 与 4 个秒杀 SKU 种子数据');
      }
      for (const sku of catalog.skus) {
        if (!sku.skuId || typeof sku.initialQty !== 'number' || sku.availableQty !== sku.initialQty || sku.lockedQty !== 0 || sku.soldQty !== 0) {
          fail('commerce-be-bootstrap', 2, 'server/commerce/catalog.mjs', `SKU ${sku.skuId} 初始库存字段必须满足 availableQty === initialQty 且 lockedQty=0, soldQty=0`);
        }
      }
    },
    async () => {
      let srvMod;
      try { srvMod = await importFresh('server/index.mjs'); } catch (e) {
        fail('commerce-be-bootstrap', 3, 'server/index.mjs', `加载 server/index.mjs 失败：${e.message}`);
      }
      if (typeof srvMod.createCommerceServer !== 'function') {
        fail('commerce-be-bootstrap', 3, 'server/index.mjs', '必须导出 createCommerceServer()');
      }
      const { server } = srvMod.createCommerceServer();
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      try {
        const port = server.address().port;
        const health = await httpJson(port, 'GET', '/api/health');
        if (health.status !== 200 || !health.json?.ok) {
          fail('commerce-be-bootstrap', 3, 'server/index.mjs', 'GET /api/health 必须返回 200 且 { ok: true }');
        }
        const skus = await httpJson(port, 'GET', '/api/skus');
        if (skus.status !== 200 || !Array.isArray(skus.json?.skus) || skus.json.skus.length < 4) {
          fail('commerce-be-bootstrap', 3, 'server/index.mjs', 'GET /api/skus 必须返回 200 与完整 SKU 列表');
        }
      } finally {
        await new Promise((r) => server.close(r));
      }
    },
  ],

  'commerce-fe-bootstrap': [
    async () => {
      assertFileKeywords('commerce-fe-bootstrap', 1, 'web/index.html', 450, [
        [/data-view=["']store["']/, '秒杀商城视图标签 data-view="store"'],
        [/data-view=["']orders["']/, '订单状态机视图标签 data-view="orders"'],
        [/data-view=["']reconcile["']/, '支付对账视图标签 data-view="reconcile"'],
        [/id=["']sku-grid["']/, 'SKU 商品卡片网格容器 #sku-grid'],
        [/id=["']orders-tbody["']/, '订单状态机表格容器 #orders-tbody'],
        [/id=["']reconcile-panel["']/, '支付对账面板容器 #reconcile-panel'],
      ]);
    },
    async () => {
      assertFileKeywords('commerce-fe-bootstrap', 2, 'web/styles.css', 400, [
        [/--bg|--surface/, '浅色交易中台设计变量'],
        [/\.sku-card|\.order-table/, 'SKU 卡片与高密度订单表格样式'],
        [/@media/, '响应式窄屏适配规则'],
      ]);
    },
    async () => {
      const code = readText('web/api-client.js');
      assertFileKeywords('commerce-fe-bootstrap', 3, 'web/api-client.js', 320, [
        [/Idempotency-Key/, '请求头透传 Idempotency-Key'],
        [/X-Buyer-Id/, '透传当前买家上下文 X-Buyer-Id'],
        [/createOrder|fetchSkus|runReconcile/, '封装核心交易 API 方法'],
      ]);
      if (/innerHTML\s*=/.test(stripComments(code))) {
        fail('commerce-fe-bootstrap', 3, 'web/api-client.js', '禁止使用 innerHTML');
      }
    },
  ],

  'commerce-stock-lock': [
    async () => {
      let mod;
      try { mod = await importFresh('server/commerce/stock-engine.mjs'); } catch (e) {
        fail('commerce-stock-lock', 1, 'server/commerce/stock-engine.mjs', `加载失败：${e.message}`);
      }
      if (typeof mod.createStockEngine !== 'function') {
        fail('commerce-stock-lock', 1, 'server/commerce/stock-engine.mjs', '必须导出 createStockEngine()');
      }
      const engine = mod.createStockEngine([
        { skuId: 'SKU-T1', title: 'Test Phone', priceCents: 199900, initialQty: 3, availableQty: 3, lockedQty: 0, soldQty: 0, version: 1, limitPerUser: 5 },
      ]);
      const r1 = engine.reserveStock('SKU-T1', 2);
      if (r1.availableQty !== 1 || r1.lockedQty !== 2 || r1.version !== 2) {
        fail('commerce-stock-lock', 1, 'server/commerce/stock-engine.mjs', 'reserveStock 必须原子扣减 availableQty、增加 lockedQty 并递增 version');
      }
      let caught = null;
      try { engine.reserveStock('SKU-T1', 2); } catch (e) { caught = e; }
      if (!caught || caught.code !== 'OUT_OF_STOCK' || caught.status !== 409) {
        fail('commerce-stock-lock', 1, 'server/commerce/stock-engine.mjs', '库存不足必须抛出 status=409, code=OUT_OF_STOCK');
      }
      const r2 = engine.releaseStock('SKU-T1', 1);
      if (r2.availableQty !== 2 || r2.lockedQty !== 1) {
        fail('commerce-stock-lock', 1, 'server/commerce/stock-engine.mjs', 'releaseStock 必须精确把 lockedQty 归还到 availableQty');
      }
      const r3 = engine.confirmSold('SKU-T1', 1);
      if (r3.lockedQty !== 0 || r3.soldQty !== 1 || r3.availableQty + r3.lockedQty + r3.soldQty !== r3.initialQty) {
        fail('commerce-stock-lock', 1, 'server/commerce/stock-engine.mjs', 'confirmSold 后必须满足 available + locked + sold === initialQty');
      }
    },
    async () => {
      const mod = await importFresh('server/commerce/stock-engine.mjs');
      const engine = mod.createStockEngine([
        { skuId: 'SKU-T2', title: 'Test Watch', priceCents: 99900, initialQty: 10, availableQty: 10, lockedQty: 0, soldQty: 0, version: 1, limitPerUser: 2 },
      ]);
      const first = engine.createOrder({ buyerId: 'u1', skuId: 'SKU-T2', qty: 1, idempotencyKey: 'idem-001', nowMs: 1000 });
      const replay = engine.createOrder({ buyerId: 'u1', skuId: 'SKU-T2', qty: 1, idempotencyKey: 'idem-001', nowMs: 1200 });
      if (replay.order.orderId !== first.order.orderId || !replay.idempotentReplay || engine.getSku('SKU-T2').lockedQty !== 1) {
        fail('commerce-stock-lock', 2, 'server/commerce/stock-engine.mjs', '相同 Idempotency-Key 重复下单必须幂等返回原订单且只扣一次库存');
      }
      let conflictErr = null;
      try { engine.createOrder({ buyerId: 'u1', skuId: 'SKU-T2', qty: 2, idempotencyKey: 'idem-001', nowMs: 1300 }); } catch (e) { conflictErr = e; }
      if (!conflictErr || conflictErr.code !== 'IDEMPOTENCY_CONFLICT' || conflictErr.status !== 409) {
        fail('commerce-stock-lock', 2, 'server/commerce/stock-engine.mjs', '相同 Idempotency-Key 但参数被篡改时必须返回 409 IDEMPOTENCY_CONFLICT');
      }
      let limitErr = null;
      try { engine.createOrder({ buyerId: 'u1', skuId: 'SKU-T2', qty: 2, idempotencyKey: 'idem-002', nowMs: 1400 }); } catch (e) { limitErr = e; }
      if (!limitErr || limitErr.code !== 'LIMIT_EXCEEDED' || limitErr.status !== 409) {
        fail('commerce-stock-lock', 2, 'server/commerce/stock-engine.mjs', '超过单用户限购 limitPerUser 必须返回 409 LIMIT_EXCEEDED');
      }
    },
    async () => {
      const mod = await importFresh('server/commerce/stock-engine.mjs');
      const engine = mod.createStockEngine([
        { skuId: 'SKU-FLASH', title: 'Flash GPU', priceCents: 499900, initialQty: 10, availableQty: 10, lockedQty: 0, soldQty: 0, version: 1, limitPerUser: 1 },
      ]);
      const results = await Promise.all(
        Array.from({ length: 50 }, (_, i) => Promise.resolve().then(() => {
          try {
            return { ok: true, data: engine.createOrder({ buyerId: `buyer-${i}`, skuId: 'SKU-FLASH', qty: 1, idempotencyKey: `flash-${i}`, nowMs: 5000 }) };
          } catch (err) {
            return { ok: false, code: err.code };
          }
        })),
      );
      const okList = results.filter((r) => r.ok);
      const oosList = results.filter((r) => !r.ok && r.code === 'OUT_OF_STOCK');
      const sku = engine.getSku('SKU-FLASH');
      if (okList.length !== 10 || oosList.length !== 40 || sku.availableQty !== 0 || sku.lockedQty !== 10) {
        fail('commerce-stock-lock', 3, 'server/commerce/stock-engine.mjs', `50 并发抢 10 件必须恰好成功 10 笔、40 笔 OUT_OF_STOCK，实际 ok=${okList.length}, oos=${oosList.length}, avail=${sku.availableQty}`);
      }
      if (okList.some((r) => r.data.order.status !== 'PENDING_PAY' || r.data.order.expireAt <= 5000)) {
        fail('commerce-stock-lock', 3, 'server/commerce/stock-engine.mjs', '新订单初始状态必须为 PENDING_PAY 且设置未来 expireAt 超时时间');
      }
    },
  ],

  'commerce-order-pay': [
    async () => {
      const stockMod = await importFresh('server/commerce/stock-engine.mjs');
      const payMod = await importFresh('server/commerce/order-payment-engine.mjs');
      const engine = stockMod.createStockEngine([
        { skuId: 'SKU-EXP', title: 'Earbuds', priceCents: 29900, initialQty: 5, availableQty: 5, lockedQty: 0, soldQty: 0, version: 1, limitPerUser: 2 },
      ]);
      const payEngine = payMod.createOrderPaymentEngine(engine, { secret: 'unit-secret' });
      const { order } = engine.createOrder({ buyerId: 'u-exp', skuId: 'SKU-EXP', qty: 2, idempotencyKey: 'exp-1', nowMs: 1000, ttlMs: 15 * 60 * 1000 });
      const early = payEngine.sweepExpiredOrders(1000 + 5 * 60 * 1000);
      if (early.closedOrderIds.length !== 0) {
        fail('commerce-order-pay', 1, 'server/commerce/order-payment-engine.mjs', '未到期订单不应被提前关单');
      }
      const after = payEngine.sweepExpiredOrders(1000 + 16 * 60 * 1000);
      const sku = engine.getSku('SKU-EXP');
      if (!after.closedOrderIds.includes(order.orderId) || engine.getOrder(order.orderId).status !== 'CLOSED_TIMEOUT' || sku.availableQty !== 5 || sku.lockedQty !== 0) {
        fail('commerce-order-pay', 1, 'server/commerce/order-payment-engine.mjs', '超时扫单必须将订单置为 CLOSED_TIMEOUT 并全额归还 lockedQty 到 availableQty');
      }
    },
    async () => {
      const stockMod = await importFresh('server/commerce/stock-engine.mjs');
      const payMod = await importFresh('server/commerce/order-payment-engine.mjs');
      const engine = stockMod.createStockEngine([
        { skuId: 'SKU-PAY', title: 'Keyboard', priceCents: 59900, initialQty: 5, availableQty: 5, lockedQty: 0, soldQty: 0, version: 1, limitPerUser: 2 },
      ]);
      const payEngine = payMod.createOrderPaymentEngine(engine, { secret: 'unit-secret' });
      const { order } = engine.createOrder({ buyerId: 'u-pay', skuId: 'SKU-PAY', qty: 1, idempotencyKey: 'pay-1', nowMs: 2000 });
      const payload = { channelTxId: 'CH-TX-001', orderId: order.orderId, amountCents: order.amountCents, paidAt: 2500 };

      let badSig = null;
      try { payEngine.handlePaymentCallback(payload, 'sha256=deadbeef'); } catch (e) { badSig = e; }
      if (!badSig || badSig.status !== 401 || badSig.code !== 'INVALID_SIGNATURE') {
        fail('commerce-order-pay', 2, 'server/commerce/order-payment-engine.mjs', '伪造支付签名必须返回 401 INVALID_SIGNATURE');
      }

      const sig = payEngine.signPayload(payload);
      const res1 = payEngine.handlePaymentCallback(payload, sig);
      const res2 = payEngine.handlePaymentCallback(payload, sig);
      const sku = engine.getSku('SKU-PAY');
      if (res1.duplicate || !res2.duplicate || engine.getOrder(order.orderId).status !== 'PAID' || sku.soldQty !== 1 || sku.lockedQty !== 0) {
        fail('commerce-order-pay', 2, 'server/commerce/order-payment-engine.mjs', '合法 HMAC 回调必须完成 locked->sold 转化，且重复 channelTxId 回调幂等忽略');
      }
    },
    async () => {
      const stockMod = await importFresh('server/commerce/stock-engine.mjs');
      const payMod = await importFresh('server/commerce/order-payment-engine.mjs');
      const engine = stockMod.createStockEngine([
        { skuId: 'SKU-REC', title: 'Monitor', priceCents: 129900, initialQty: 5, availableQty: 5, lockedQty: 0, soldQty: 0, version: 1, limitPerUser: 2 },
      ]);
      const payEngine = payMod.createOrderPaymentEngine(engine, { secret: 'unit-secret' });
      const { order: o1 } = engine.createOrder({ buyerId: 'u-r1', skuId: 'SKU-REC', qty: 1, idempotencyKey: 'rec-1', nowMs: 3000 });
      const { order: o2 } = engine.createOrder({ buyerId: 'u-r2', skuId: 'SKU-REC', qty: 1, idempotencyKey: 'rec-2', nowMs: 3100 });
      const p1 = { channelTxId: 'CH-R1', orderId: o1.orderId, amountCents: o1.amountCents, paidAt: 3200 };
      payEngine.handlePaymentCallback(p1, payEngine.signPayload(p1));

      const report = payEngine.reconcileLedger([
        { channelTxId: 'CH-R1', orderId: o1.orderId, amountCents: o1.amountCents, status: 'SUCCESS' },
        { channelTxId: 'CH-R2', orderId: o2.orderId, amountCents: o2.amountCents, status: 'SUCCESS' },
      ]);
      if (report.matchedCount !== 1 || report.diffs.length !== 1 || report.diffs[0].type !== 'MISSING_LOCAL_PAID') {
        fail('commerce-order-pay', 3, 'server/commerce/order-payment-engine.mjs', '日终对账必须精准识别渠道已扣款但本地未入账的 MISSING_LOCAL_PAID 单边账');
      }
      const healed = payEngine.reconcileLedger(
        [
          { channelTxId: 'CH-R1', orderId: o1.orderId, amountCents: o1.amountCents, status: 'SUCCESS' },
          { channelTxId: 'CH-R2', orderId: o2.orderId, amountCents: o2.amountCents, status: 'SUCCESS' },
        ],
        { autoHeal: true },
      );
      if (healed.healedCount !== 1 || engine.getOrder(o2.orderId).status !== 'PAID') {
        fail('commerce-order-pay', 3, 'server/commerce/order-payment-engine.mjs', 'autoHeal=true 时必须自动补单并将差异平账');
      }
    },
  ],

  'commerce-console-app': [
    async () => {
      const code = readText('web/app.js');
      const stripped = stripComments(code);
      assertFileKeywords('commerce-console-app', 1, 'web/app.js', 900, [
        [/renderStore|renderSkus/, '秒杀商品卡片渲染函数'],
        [/runFlashSaleStress|stress/i, '50 并发秒杀压测触发交互'],
        [/createElement|textContent/, '使用安全 DOM API 构建界面'],
      ]);
      if (/innerHTML\s*=|outerHTML\s*=|insertAdjacentHTML/.test(stripped)) {
        fail('commerce-console-app', 1, 'web/app.js', '检测到 innerHTML / outerHTML / insertAdjacentHTML，违反防 XSS 红线');
      }
    },
    async () => {
      assertFileKeywords('commerce-console-app', 2, 'web/app.js', 1400, [
        [/sweepExpired|sweep-expired/, '模拟超时扫单触发交互'],
        [/simulatePay|payments\/callback|sendPaymentCallback/, '支付回调与重复回调幂等演练'],
        [/CLOSED_TIMEOUT|PENDING_PAY/, '订单状态机中文徽章渲染'],
      ]);
    },
    async () => {
      assertFileKeywords('commerce-console-app', 3, 'web/app.js', 1800, [
        [/reconcile\/run|runReconcile/, '日终对账与一键平账调用'],
        [/MISSING_LOCAL_PAID|INVALID_SIGNATURE|forged-sig/, '对账单边账或伪造签名演练反馈'],
      ]);
      const srvMod = await importFresh('server/index.mjs');
      const { server } = srvMod.createCommerceServer();
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      try {
        const port = server.address().port;
        const html = await httpJson(port, 'GET', '/');
        if (html.status !== 200 || !html.raw.includes('sku-grid')) {
          fail('commerce-console-app', 3, 'server/index.mjs', 'GET / 必须返回完整可运行的 web/index.html 交易中台页面');
        }
        const stress = await httpJson(port, 'POST', '/api/stress/flash-sale', { concurrency: 50 });
        if (stress.status !== 200 || stress.json?.oversoldCount !== 0 || !stress.json?.invariantHolds) {
          fail('commerce-console-app', 3, 'server/index.mjs', 'POST /api/stress/flash-sale 必须返回零超卖且库存守恒校验通过');
        }
      } finally {
        await new Promise((r) => server.close(r));
      }
    },
  ],

  'commerce-stress-reconcile-eval': [
    async () => {
      assertFileKeywords('commerce-stress-reconcile-eval', 1, 'tests/commerce-stress-reconcile.test.mjs', 500, [
        [/50|concurrency/i, '50 并发抢扣防超卖测试'],
        [/OUT_OF_STOCK/, '409 OUT_OF_STOCK 断言'],
        [/Idempotency|幂等/i, 'Idempotency-Key 幂等下单断言'],
      ]);
    },
    async () => {
      assertFileKeywords('commerce-stress-reconcile-eval', 2, 'tests/commerce-stress-reconcile.test.mjs', 750, [
        [/INVALID_SIGNATURE|401/, '伪造 HMAC 签名 401 断言'],
        [/sweepExpired|CLOSED_TIMEOUT/, '超时关单释放库存守恒断言'],
      ]);
      try {
        execFileSync(process.execPath, ['--test', 'tests/commerce-stress-reconcile.test.mjs'], { cwd: ROOT, stdio: 'pipe' });
      } catch (e) {
        fail('commerce-stress-reconcile-eval', 2, 'tests/commerce-stress-reconcile.test.mjs', `并发与安全单测执行失败：${e.stderr?.toString() || e.message}`);
      }
    },
    async () => {
      const raw = readText('eval/reconcile-scenarios.json');
      let scenarios;
      try { scenarios = JSON.parse(raw); } catch {
        fail('commerce-stress-reconcile-eval', 3, 'eval/reconcile-scenarios.json', 'eval/reconcile-scenarios.json 不是合法 JSON');
      }
      if (!Array.isArray(scenarios) || scenarios.length < 12) {
        fail('commerce-stress-reconcile-eval', 3, 'eval/reconcile-scenarios.json', '至少需要 12 组交易与对账确定性评测场景');
      }
      try {
        const out = execFileSync(process.execPath, ['eval/run-eval.mjs'], { cwd: ROOT, encoding: 'utf8' });
        if (!/100%|PASS/.test(out)) {
          fail('commerce-stress-reconcile-eval', 3, 'eval/run-eval.mjs', 'eval/run-eval.mjs 输出未达成 100% PASS 门禁');
        }
      } catch (e) {
        fail('commerce-stress-reconcile-eval', 3, 'eval/run-eval.mjs', `对账评测门禁失败：${e.stderr?.toString() || e.message}`);
      }
    },
  ],

  'commerce-docker-release': [
    async () => {
      assertFileKeywords('commerce-docker-release', 1, 'Dockerfile', 260, [
        [/FROM\s+node:22.*AS\s+\w+/i, '多阶段构建（FROM node:22 ... AS ...）'],
        [/USER\s+node/i, '最小权限非 root 用户 USER node'],
        [/HEALTHCHECK/i, '内置 /api/health 容器健康探针'],
      ]);
    },
    async () => {
      assertFileKeywords('commerce-docker-release', 2, '.github/workflows/ci.yml', 320, [
        [/tests\/commerce-stress-reconcile\.test\.mjs|npm test/, 'CI 运行并发防超卖与安全单测'],
        [/eval\/run-eval\.mjs/, 'CI 运行 12 组对账评测门禁'],
        [/docker\s+build/i, 'CI 校验 Docker 镜像构建'],
      ]);
    },
    async () => {
      assertFileKeywords('commerce-docker-release', 3, 'docs/deploy.md', 380, [
        [/预热|热点|Redis/, '大促热点 SKU 预热与库存隔离策略'],
        [/对账|补单/, '支付回调异常与日终对账应急处置'],
        [/回滚|灰度|健康检查/, '零停机发布与回滚手册'],
      ]);
    },
  ],
};

async function runModule(modName, stepArg) {
  const steps = MODULES[modName];
  if (!steps) {
    console.error(`Unknown module: ${modName}`);
    process.exit(2);
  }
  const indices = stepArg ? [Number(stepArg) - 1] : steps.map((_, i) => i);
  for (const idx of indices) {
    if (!steps[idx]) {
      console.error(`Invalid step ${idx + 1} for ${modName}`);
      process.exit(2);
    }
    await steps[idx]();
    console.log(`[PASS] ${modName} --step=${idx + 1}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--check-integrity')) {
    checkIntegrity();
    return;
  }
  if (args.includes('--all')) {
    checkIntegrity();
    for (const modName of Object.keys(MODULES)) {
      await runModule(modName, null);
    }
    console.log('[PASS] ALL 10 MODULES (30 STEPS) VERIFIED GREEN!');
    return;
  }
  const modName = args.find((a) => !a.startsWith('--'));
  const stepFlag = args.find((a) => a.startsWith('--step='));
  const stepNum = stepFlag ? stepFlag.split('=')[1] : null;
  if (!modName) {
    console.error('Usage: node checks/verify.mjs <module-id> [--step=1..3] | --all | --check-integrity');
    process.exit(2);
  }
  await runModule(modName, stepNum);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
