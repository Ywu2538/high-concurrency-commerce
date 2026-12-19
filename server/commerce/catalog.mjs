export function createInitialCatalog() {
  const spus = [
    { spuId: 'SPU-1001', title: 'AirPro 钛合金旗舰手机 2026', category: '数码旗舰', brand: 'MallPulse' },
    { spuId: 'SPU-1002', title: 'RTX-Mini 桌面 AI 算力盒子', category: '极客硬件', brand: 'ComputeLab' },
    { spuId: 'SPU-1003', title: 'KeyFlow 75 客制化矮轴机械键盘', category: '外设精选', brand: 'KeyFlow' },
  ];

  const skus = [
    {
      skuId: 'SKU-AIR-256',
      spuId: 'SPU-1001',
      title: 'AirPro 钛合金旗舰手机',
      specLabel: '原色钛 · 256GB',
      priceCents: 499900,
      originalPriceCents: 599900,
      initialQty: 10,
      availableQty: 10,
      lockedQty: 0,
      soldQty: 0,
      limitPerUser: 2,
      version: 1,
    },
    {
      skuId: 'SKU-AIR-512',
      spuId: 'SPU-1001',
      title: 'AirPro 钛合金旗舰手机',
      specLabel: '星际黑 · 512GB',
      priceCents: 579900,
      originalPriceCents: 679900,
      initialQty: 8,
      availableQty: 8,
      lockedQty: 0,
      soldQty: 0,
      limitPerUser: 2,
      version: 1,
    },
    {
      skuId: 'SKU-AI-BOX',
      spuId: 'SPU-1002',
      title: 'RTX-Mini 桌面 AI 算力盒子',
      specLabel: '64GB 统一内存 · 限量秒杀',
      priceCents: 699900,
      originalPriceCents: 849900,
      initialQty: 6,
      availableQty: 6,
      lockedQty: 0,
      soldQty: 0,
      limitPerUser: 1,
      version: 1,
    },
    {
      skuId: 'SKU-KEY-75',
      spuId: 'SPU-1003',
      title: 'KeyFlow 75 矮轴机械键盘',
      specLabel: '阳极银 · 静音青轴',
      priceCents: 49900,
      originalPriceCents: 69900,
      initialQty: 20,
      availableQty: 20,
      lockedQty: 0,
      soldQty: 0,
      limitPerUser: 3,
      version: 1,
    },
  ];

  return { spus, skus };
}
