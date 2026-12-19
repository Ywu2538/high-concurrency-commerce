# 多语言后端 / 前端技术栈扩展契约

本仓库默认提供零外部依赖的 **Node.js 22 (ESM)** 教学与黑盒验证实现，同时预留以下企业级多技术栈目录契约：

- `stacks/java/`：Spring Boot 3 + Redisson / PostgreSQL 乐观锁（`@Version`）+ RocketMQ/Redis 延迟关单
- `stacks/go/`：Go 1.23 + Gin + pgx 行级锁 / Lua 原子扣减脚本
- `stacks/python/`：FastAPI + SQLAlchemy 2.0 + Celery 延迟扫单
- `stacks/vue/`：Vue 3 + Element Plus 交易中台前端实现

所有扩展栈共享同一份 `docs/openapi.yaml` 与 `checks/verify.mjs` 黑盒行为契约。
