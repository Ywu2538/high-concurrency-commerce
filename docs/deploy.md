# MallPulse 大促上线、热点预热与回滚手册

## 1. 热点 SKU 预热与库存隔离
- 大促开抢前 10 分钟通过预热脚本将秒杀 SKU 的可售余额、限购阈值加载至 Redis 热点分片，并开启网关单买家速率限制。
- 数据库层保留 `sku_inventory` 的 `CHECK (available_qty >= 0)` 与乐观锁 `version` 作为最后一道零超卖兜底防线。

## 2. 支付回调异常与日终对账处置
- 监控 `401 INVALID_SIGNATURE` 告警，若出现激增立即核对网关公钥轮换或恶意重放来源 IP。
- 每日 00:30 与每小时增量执行 `POST /api/reconcile/run`，对 `MISSING_LOCAL_PAID` 自动补单，对已关单延迟支付单自动转原路退款队列。

## 3. 零停机灰度发布与回滚步骤
- 发布前要求 CI 中 50 并发防超卖测试、12 组对账评测与非 root Docker 镜像全部绿灯。
- 新副本接入前等待 `/api/health` 连续 3 次返回 200 且 `invariantHolds=true`；若 P95 延迟或 5xx 异常，立即切换回上一不可变镜像标签并保留交易审计日志。
