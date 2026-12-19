# MallPulse 高并发电商秒杀、SKU 防超卖与支付幂等对账系统 PRD

## 1. 业务背景与 SPU / SKU 三态库存模型
面向大促秒杀与常规零售并存的交易中台（对标 `macrozheng/mall` 与 `Medusa`），系统严格区分商品主档 **SPU**（Standard Product Unit，承载标题、分类、图文描述）与最小可售库存单元 **SKU**（Stock Keeping Unit，承载颜色/容量规格、秒杀价、每人限购数 `limitPerUser` 与三态库存）。

每个 SKU 在任意时刻必须满足 **库存守恒恒等式**：
- `available`（可售库存）：当前允许被下单预占的剩余数量，硬约束 `available >= 0`。
- `locked`（预占锁定库存）：用户已创建 `PENDING_PAY` 订单但尚未完成支付的冻结库存，硬约束 `locked >= 0`。
- `sold`（已售库存）：收到合法支付回调确认成交后的终态销量，硬约束 `sold >= 0`。
- 守恒定律：`available + locked + sold === initialQty`，任何并发与异常流程不得打破。

## 2. 订单状态机与 15 分钟延迟关单规则
订单全生命周期严格受控于有限状态机（FSM），禁止物理删除订单：
- `PENDING_PAY`（待支付）：锁库成功后进入此状态，设置 `expireAt = createdAt + 15 分钟`（TTL）。
- `PENDING_PAY -> PAID`：仅当收到通过 HMAC-SHA256 验签的支付网关回调且金额一致时触发，原子将 `locked -> sold`。
- `PENDING_PAY -> CLOSED_TIMEOUT`：延迟扫单任务扫描到 `now >= expireAt` 的未付订单，将其置为超时关单并原子将 `locked -> available` 归还库存。
- `PAID -> REFUNDED`：仅已支付订单可发起售后退款并记录资金冲销。

## 3. 核心防线与量化验收红线
1. **50 并发抢扣零超卖**：50 个并发买家争抢 10 件秒杀 SKU 时，恰好 10 笔创建 `PENDING_PAY`，其余 40 笔必须被拦截并返回 `409 OUT_OF_STOCK`，严禁出现负库存。
2. **下单与支付双层幂等**：下单接口强制要求 `Idempotency-Key`，相同 Key 同参数重放必须返回原订单且不二次锁库；篡改 SKU/数量返回 `409 IDEMPOTENCY_CONFLICT`。支付回调按 `channelTxId` 去重，重复回调幂等忽略。
3. **支付防伪造与日终自动对账**：支付回调使用 `X-Pay-Signature` HMAC-SHA256 验签，伪造签名返回 `401 INVALID_SIGNATURE`；日终对账引擎 100% 识别渠道已扣款但本地掉单（`MISSING_LOCAL_PAID`）及金额篡改（`AMOUNT_MISMATCH`）并支持一键补单平账。
