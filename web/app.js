import {
  createOrder, fetchOrders, fetchSkus, resetDemo, runFlashSaleStress,
  runReconcile, sendPaymentCallback, setCurrentBuyer, sweepExpired,
} from './api-client.js';

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = String(text);
  return node;
};

const yuan = (cents) => `¥${(cents / 100).toFixed(2)}`;
const toastEl = document.getElementById('toast');

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
}

function switchView(name) {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === name);
  });
  ['store', 'orders', 'reconcile'].forEach((v) => {
    document.getElementById(`view-${v}`).classList.toggle('hidden', v !== name);
  });
}

async function renderStore() {
  const { skus } = await fetchSkus();
  const grid = document.getElementById('sku-grid');
  grid.replaceChildren();

  for (const sku of skus) {
    const card = el('article', 'sku-card');
    card.append(
      el('div', '', `${sku.title} · ${sku.specLabel}`),
      el('div', 'sku-price', yuan(sku.priceCents)),
    );

    const bar = el('div', 'stock-bar');
    const a = el('div', 'seg-avail');
    a.style.width = `${(sku.availableQty / sku.initialQty) * 100}%`;
    const l = el('div', 'seg-lock');
    l.style.width = `${(sku.lockedQty / sku.initialQty) * 100}%`;
    const s = el('div', 'seg-sold');
    s.style.width = `${(sku.soldQty / sku.initialQty) * 100}%`;
    bar.append(a, l, s);

    const meta = el('div', 'stock-meta', `可售 ${sku.availableQty} | 锁定 ${sku.lockedQty} | 已售 ${sku.soldQty} (限购 ${sku.limitPerUser})`);
    const btn = el('button', 'btn-primary', sku.availableQty > 0 ? '幂等下单抢购（锁库存）' : '已抢光 (409 OUT_OF_STOCK)');
    btn.type = 'button';
    btn.disabled = sku.availableQty <= 0;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const res = await createOrder(sku.skuId, 1);
        showToast(`下单成功：${res.order.orderId} 已进入 PENDING_PAY，库存锁版本 v${res.sku.version}`);
        await refreshAll();
      } catch (err) {
        showToast(`下单拦截 [${err.code}]：${err.message}`);
        await refreshAll();
      }
    });
    card.append(bar, meta, btn);
    grid.append(card);
  }
}

async function renderOrders() {
  const { orders } = await fetchOrders();
  const tbody = document.getElementById('orders-tbody');
  tbody.replaceChildren();
  if (!orders.length) {
    const tr = el('tr');
    const td = el('td', '', '暂无订单，请先在「秒杀商城」下单。');
    td.colSpan = 6;
    tr.append(td);
    tbody.append(tr);
    return;
  }

  for (const order of orders) {
    const tr = el('tr');
    tr.append(
      el('td', '', order.orderId),
      el('td', '', order.buyerId),
      el('td', '', `${order.skuTitle} (${order.specLabel}) x${order.qty}`),
      el('td', '', yuan(order.amountCents)),
    );
    const stTd = el('td');
    stTd.append(el('span', `badge badge-${order.status}`, order.status));
    tr.append(stTd);

    const opTd = el('td');
    if (order.status === 'PENDING_PAY') {
      const payBtn = el('button', 'btn-ok', '模拟合法支付回调');
      payBtn.type = 'button';
      payBtn.addEventListener('click', async () => {
        const txId = `CH-${order.orderId}`;
        const r = await sendPaymentCallback({ orderId: order.orderId, amountCents: order.amountCents, channelTxId: txId, simulateValidSignature: true });
        showToast(`${order.orderId} 支付入账完成（duplicate=${r.duplicate}），库存 locked -> sold`);
        await refreshAll();
      });
      opTd.append(payBtn);
    } else if (order.status === 'PAID') {
      const replayBtn = el('button', 'btn-ghost', '重放重复回调（测幂等）');
      replayBtn.type = 'button';
      replayBtn.addEventListener('click', async () => {
        const r = await sendPaymentCallback({ orderId: order.orderId, amountCents: order.amountCents, channelTxId: order.channelTxId, simulateValidSignature: true });
        showToast(`重复回调已幂等忽略（duplicate=${r.duplicate}），库存与实付零变化`);
      });
      opTd.append(replayBtn);
    } else {
      opTd.append(el('span', '', '库存已归还'));
    }
    tr.append(opTd);
    tbody.append(tr);
  }
}

function renderReconcileReport(report) {
  const panel = document.getElementById('reconcile-panel');
  panel.replaceChildren();
  panel.append(
    el('p', '', `渠道账单笔数：${report.totalChannelRows} | 已对齐：${report.matchedCount} | 自动补单：${report.healedCount} | 残余差异：${report.diffCount} (${report.balanced ? '账实 100% 平衡' : '发现单边账差异'})`),
  );
  for (const diff of report.diffs || []) {
    panel.append(el('div', '', `[${diff.type}] 订单 ${diff.orderId} / 流水 ${diff.channelTxId}：${diff.reason}`));
  }
}

async function refreshAll() {
  await Promise.all([renderStore(), renderOrders()]);
}

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});
document.getElementById('buyer-select').addEventListener('change', (e) => {
  setCurrentBuyer(e.target.value);
  showToast(`已切换买家上下文：${e.target.value}`);
});
document.getElementById('btn-stress').addEventListener('click', async () => {
  const res = await runFlashSaleStress(50);
  const box = document.getElementById('stress-result');
  box.replaceChildren(
    el('strong', '', `50 并发抢购 10 件压测完成：成功锁库 ${res.lockedCount} 笔 | 拦截超卖 ${res.oosCount} 笔 (409 OUT_OF_STOCK) | 负库存次数 ${res.oversoldCount} | 守恒校验 ${res.invariantHolds ? 'PASS' : 'FAIL'}`),
  );
  box.classList.remove('hidden');
});
document.getElementById('btn-sweep').addEventListener('click', async () => {
  const res = await sweepExpired(16);
  showToast(`超时扫单完成：自动关单 ${res.closedOrderIds.length} 笔，锁定库存已精确归还`);
  await refreshAll();
});
document.getElementById('btn-forged-sig').addEventListener('click', async () => {
  try {
    await sendPaymentCallback({ orderId: 'ORD-1001', amountCents: 1, channelTxId: 'CH-EVIL', simulateValidSignature: false, signature: 'sha256=forged' });
  } catch (err) {
    showToast(`安全拦截成功 [${err.status} ${err.code}]：${err.message}`);
  }
});
document.getElementById('btn-reconcile-check').addEventListener('click', async () => {
  const { report } = await runReconcile({ includePendingDrop: true, autoHeal: false });
  renderReconcileReport(report);
  showToast(`对账完成：发现 ${report.diffCount} 笔差异（含待支付掉单模拟）`);
});
document.getElementById('btn-reconcile-heal').addEventListener('click', async () => {
  const { report } = await runReconcile({ includePendingDrop: true, autoHeal: true });
  renderReconcileReport(report);
  showToast(`一键补单平账完成：已修复 ${report.healedCount} 笔单边账`);
  await refreshAll();
});
document.getElementById('btn-reset').addEventListener('click', async () => {
  await resetDemo();
  document.getElementById('stress-result').classList.add('hidden');
  document.getElementById('reconcile-panel').replaceChildren();
  showToast('演示数据已重置为初始库存');
  await refreshAll();
});

refreshAll();
