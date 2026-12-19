# MallPulse · 高并发电商秒杀、SKU 防超卖与支付幂等对账系统

SuperUnknown 项目实战课 #5 官方独立模板仓库（对标 `macrozheng/mall` 85k+★ & `Medusa` 37k+★）。

## 分支说明（极速双分支模型）
- `main`（默认起点）：包含 10 个模块的工程骨架、`AGENTS.md`、`checks/verify.mjs` 黑盒自检脚本与 GitHub Actions / Gitee Go 判题工作流。
- `solution`（官方参考实现）：10/10 模块全绿参考解，运行 `npm start` 即可打开完整可交互的浅色交易中台（秒杀压测 + 订单超时关单 + 支付日终对账）。

## 快速本地体验（在完成开发或切换到参考实现后）
```bash
npm start
# 打开 http://127.0.0.1:3000
node checks/verify.mjs --all
```
