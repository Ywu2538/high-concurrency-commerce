# 交易中台后端四层分层架构与单向依赖边界

1. **入口路由与幂等中间件层（`server/index.mjs`）**
   - 统一解析 JSON Body、提取 `X-Buyer-Id`、`Idempotency-Key` 与 `X-Pay-Signature` 请求头。
   - 统一异常拦截映射为标准 JSON 错误体 `{ code, message }` 与精确 HTTP 状态码（`400/401/404/409`）。
2. **交易目录与种子层（`server/commerce/catalog.mjs`）**
   - 维护 SPU/SKU 主档与大促初始库存快照，保证初始状态 `availableQty === initialQty`。
3. **原子库存锁与订单引擎层（`server/commerce/stock-engine.mjs`）**
   - 纯内存/事务级原子状态操作：`reserveStock`、`releaseStock`、`confirmSold` 与幂等 `createOrder`。
   - 单向依赖目录定义，不反向依赖 HTTP 层，可直接被单测与并发压测框架调用。
4. **状态机、HMAC 验签与日终对账编排层（`server/commerce/order-payment-engine.mjs`）**
   - 负责 `sweepExpiredOrders` 延迟扫单释放、`signPayload / verifySignature` 防伪造验签、`handlePaymentCallback` 回调幂等入账以及 `reconcileLedger` 渠道差异识别与自动平账。
