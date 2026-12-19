-- MallPulse High-Concurrency Commerce PostgreSQL 17 Schema
CREATE TABLE IF NOT EXISTS spu_products (
  spu_id        VARCHAR(40) PRIMARY KEY,
  title         VARCHAR(160) NOT NULL,
  category      VARCHAR(60)  NOT NULL,
  brand         VARCHAR(60)  NOT NULL,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sku_inventory (
  sku_id         VARCHAR(40) PRIMARY KEY,
  spu_id         VARCHAR(40) NOT NULL REFERENCES spu_products(spu_id),
  spec_label     VARCHAR(120) NOT NULL,
  price_cents    INTEGER NOT NULL CHECK (price_cents > 0),
  initial_qty    INTEGER NOT NULL CHECK (initial_qty >= 0),
  available_qty  INTEGER NOT NULL CHECK (available_qty >= 0),
  locked_qty     INTEGER NOT NULL CHECK (locked_qty >= 0),
  sold_qty       INTEGER NOT NULL CHECK (sold_qty >= 0),
  limit_per_user INTEGER NOT NULL DEFAULT 2 CHECK (limit_per_user > 0),
  version        BIGINT  NOT NULL DEFAULT 1,
  CHECK (available_qty + locked_qty + sold_qty = initial_qty)
);

CREATE TABLE IF NOT EXISTS trade_orders (
  order_id         VARCHAR(48) PRIMARY KEY,
  buyer_id         VARCHAR(64) NOT NULL,
  sku_id           VARCHAR(40) NOT NULL REFERENCES sku_inventory(sku_id),
  qty              INTEGER NOT NULL CHECK (qty > 0),
  amount_cents     INTEGER NOT NULL CHECK (amount_cents > 0),
  status           VARCHAR(24) NOT NULL CHECK (status IN ('PENDING_PAY', 'PAID', 'CLOSED_TIMEOUT', 'REFUNDED')),
  idempotency_key  VARCHAR(128) NOT NULL UNIQUE,
  expire_at        TIMESTAMPTZ NOT NULL,
  paid_at          TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trade_orders_status_expire ON trade_orders(status, expire_at);

CREATE TABLE IF NOT EXISTS payment_callbacks (
  channel_tx_id  VARCHAR(64) PRIMARY KEY,
  order_id       VARCHAR(48) NOT NULL REFERENCES trade_orders(order_id),
  amount_cents   INTEGER NOT NULL,
  signature      VARCHAR(128) NOT NULL,
  received_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reconcile_diffs (
  diff_id        BIGSERIAL PRIMARY KEY,
  batch_date     DATE NOT NULL,
  channel_tx_id  VARCHAR(64) NOT NULL,
  order_id       VARCHAR(48),
  diff_type      VARCHAR(32) NOT NULL CHECK (diff_type IN ('MISSING_LOCAL_PAID', 'AMOUNT_MISMATCH', 'DUPLICATE_OR_UNKNOWN')),
  resolved       BOOLEAN NOT NULL DEFAULT FALSE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
