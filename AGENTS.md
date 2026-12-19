# AI Agent 协作红线（High-Concurrency Commerce · MallPulse）

1. **按步骤精准实现**：只改动当前模块当前步骤对应的文件，不要跨模块偷跑或一次性重写整个仓库。
2. **严禁篡改判题基础设施**：绝不能修改 `checks/verify.mjs`、`checks/manifest.json`、`.github/workflows/course-check.yml`、`.workflow/course-check.yml` 或 `.su-verify`。
3. **高并发防超卖铁律**：
   - 库存恒等式 `availableQty + lockedQty + soldQty === initialQty` 且三者永不为负；超库存必须返回 `409 OUT_OF_STOCK`。
   - 相同 `Idempotency-Key` 必须幂等返回原订单且绝不重复锁库；篡改参数必须返回 `409 IDEMPOTENCY_CONFLICT`。
   - 支付回调必须使用 `crypto.timingSafeEqual` 校检 HMAC-SHA256 签名，伪造签名返回 `401 INVALID_SIGNATURE`，重复 `channelTxId` 必须幂等忽略。
4. **前端防 XSS 铁律**：严禁在 `web/` 中使用 `innerHTML`、`outerHTML` 或 `insertAdjacentHTML`，统一使用 `document.createElement` 与 `textContent`。
5. **先自检再提交**：每完成一步必须先跑 `node checks/verify.mjs <module-id> --step=<k>` 看到 PASS 后再向用户汇报核心 git diff。
