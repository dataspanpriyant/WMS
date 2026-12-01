import type { Lot, Order, Product, State } from "./wms";

type PurchaseOrder = State["purchaseOrders"][number];

export type InventoryExpiryInputs = {
  warehouseScope: string;
  skuFilter: string;
  categoryFilter: string;
  batchFilter: string;
  historyWindowDays: number;
  expiryWindowDays: number;
  leadTimeDays: number | null;
  safetyStock: number | null;
  discountUpliftPct: number;
  dailyDemandOverride: number | null;
};

export type LotExpiryRisk = {
  lotId: string;
  productId: string;
  batch: string;
  expiry: string;
  usableQty: number;
  daysToExpiry: number | null;
  status: "Expired" | "At-Risk" | "Safe" | "Unverified" | "Non-expiry";
  consumableQty: number | null;
  atRiskQty: number | null;
};

export type SkuInventorySummary = {
  productId: string;
  productName: string;
  category: string;
  price: number;
  dailyDemand: number | null;
  simulatedDailyDemand: number | null;
  usableStock: number;
  expiredQty: number;
  expiringQty: number;
  atRiskQty: number;
  atRiskValue: number | null;
  unverifiedQty: number;
  openPoQty: number;
  overduePoQty: number;
  reorderPoint: number | null;
  needsReorder: boolean | null;
  stockCoverDays: number | null;
};

export type AgeingBuckets = {
  expired: number;
  d0to7: number;
  d8to30: number;
  d31to90: number;
  d90plus: number;
  unverified: number;
};

export type InventoryExpiryResult = {
  totalExpiringQty: number;
  totalExpiredQty: number;
  totalUnverifiedQty: number;
  totalAtRiskQty: number;
  totalAtRiskValue: number | null;
  avgStockCoverDays: number | null;
  reorderSkusCount: number | null;
  overduePoCount: number;
  overduePoQty: number;
  skuSummaries: SkuInventorySummary[];
  ageingBuckets: AgeingBuckets;
  recommendation: {
    title: string;
    reason: string;
    tone: "danger" | "warning" | "healthy";
  };
};

function startOfDayMs(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

export function simulateInventoryExpiry(
  products: Product[],
  lots: Lot[],
  orders: Order[],
  purchaseOrders: (PurchaseOrder & { expectedDate?: string })[],
  inputs: InventoryExpiryInputs,
  nowMs: number = Date.now()
): InventoryExpiryResult {
  const todayStart = startOfDayMs(nowMs);
  const windowDays = Math.max(1, inputs.historyWindowDays);
  const windowStartMs = nowMs - windowDays * 86400000;

  // 1. Order demand per SKU in warehouse scope & history window
  const orderedBySku = new Map<string, number>();
  for (const order of orders) {
    if (inputs.warehouseScope !== "ALL" && order.warehouse && order.warehouse !== inputs.warehouseScope) {
      continue;
    }
    const status = (order.status || "").toLowerCase();
    if (status === "cancelled" || status === "draft") continue;

    const dateStr = order.createdAt || order.pickedAt;
    if (dateStr) {
      const ms = Date.parse(dateStr);
      if (!Number.isNaN(ms) && ms < windowStartMs) continue;
    }

    if (order.lines && order.lines.length > 0) {
      for (const line of order.lines) {
        orderedBySku.set(line.product, (orderedBySku.get(line.product) || 0) + Math.max(0, line.qty || 0));
      }
    } else if (order.product) {
      orderedBySku.set(order.product, (orderedBySku.get(order.product) || 0) + Math.max(0, order.qty || 0));
    }
  }

  // 2. Open POs & Overdue POs per SKU
  const openPoBySku = new Map<string, number>();
  const overduePoBySku = new Map<string, number>();
  let overduePoCount = 0;
  let overduePoQty = 0;

  for (const po of purchaseOrders) {
    if (inputs.warehouseScope !== "ALL" && po.warehouse && po.warehouse !== inputs.warehouseScope) {
      continue;
    }
    const status = (po.status || "") as string;
    if (status === "Closed" || status === "Draft" || status === "Cancelled") continue;

    let isOverdue = false;
    if (po.expectedDate) {
      const dueMs = Date.parse(po.expectedDate);
      if (!Number.isNaN(dueMs) && dueMs < todayStart) {
        isOverdue = true;
      }
    }

    const lines = po.lines && po.lines.length > 0 ? po.lines : [{ product: po.product, qty: po.qty, receivedQty: po.receivedQty }];
    let poRemaining = 0;
    for (const line of lines) {
      const rem = Math.max(0, (line.qty || 0) - (line.receivedQty || 0));
      if (rem <= 0) continue;
      poRemaining += rem;
      if (isOverdue) {
        overduePoBySku.set(line.product, (overduePoBySku.get(line.product) || 0) + rem);
      } else {
        openPoBySku.set(line.product, (openPoBySku.get(line.product) || 0) + rem);
      }
    }
    if (isOverdue && poRemaining > 0) {
      overduePoCount += 1;
      overduePoQty += poRemaining;
    }
  }

  // 3. Filter products
  const filteredProducts = products.filter((p) => {
    if (inputs.skuFilter !== "ALL" && p.id !== inputs.skuFilter) return false;
    if (inputs.categoryFilter !== "ALL" && p.category !== inputs.categoryFilter) return false;
    return true;
  });

  const buckets: AgeingBuckets = {
    expired: 0,
    d0to7: 0,
    d8to30: 0,
    d31to90: 0,
    d90plus: 0,
    unverified: 0,
  };

  const skuSummaries: SkuInventorySummary[] = [];
  let totalExpiringQty = 0;
  let totalExpiredQty = 0;
  let totalUnverifiedQty = 0;
  let totalAtRiskQty = 0;
  let totalAtRiskValueSum = 0;
  let hasAtRiskValue = false;
  let coverDaysSum = 0;
  let coverDaysCount = 0;
  let reorderSkusCount = 0;
  let hasReorderEval = false;

  for (const product of filteredProducts) {
    const skuLots = lots.filter((l) => {
      if (l.product !== product.id) return false;
      if (inputs.warehouseScope !== "ALL" && l.warehouse && l.warehouse !== inputs.warehouseScope) {
        return false;
      }
      if (inputs.batchFilter !== "ALL" && l.batch !== inputs.batchFilter) return false;
      return true;
    });

    if (skuLots.length === 0 && !orderedBySku.has(product.id) && inputs.skuFilter === "ALL") {
      continue;
    }

    const isExpiryTracked =
      product.productType !== "Non-perishable" && product.expiryTracking !== false;

    const historyUnits = orderedBySku.get(product.id);
    const baseDailyDemand =
      inputs.dailyDemandOverride !== null
        ? Math.max(0, inputs.dailyDemandOverride)
        : historyUnits !== undefined && historyUnits > 0
        ? historyUnits / windowDays
        : null;

    let usableStock = 0;
    let expiredQty = 0;
    let expiringQty = 0;
    let unverifiedQty = 0;

    const fefoLots: { lot: Lot; usable: number; daysToExpiry: number }[] = [];

    for (const lot of skuLots) {
      const free = Math.max(0, (lot.qty || 0) - (lot.reserved || 0));
      if (free <= 0) continue;

      if (!isExpiryTracked) {
        usableStock += free;
        continue;
      }

      if (!lot.expiry) {
        unverifiedQty += free;
        totalUnverifiedQty += free;
        buckets.unverified += free;
        usableStock += free;
        continue;
      }

      const expMs = Date.parse(lot.expiry);
      if (Number.isNaN(expMs)) {
        unverifiedQty += free;
        totalUnverifiedQty += free;
        buckets.unverified += free;
        usableStock += free;
        continue;
      }

      const expDay = startOfDayMs(expMs);
      const daysToExpiry = Math.floor((expDay - todayStart) / 86400000);

      if (daysToExpiry < 0) {
        expiredQty += free;
        totalExpiredQty += free;
        buckets.expired += free;
      } else {
        usableStock += free;
        if (daysToExpiry <= inputs.expiryWindowDays) {
          expiringQty += free;
          totalExpiringQty += free;
        }
        if (daysToExpiry <= 7) buckets.d0to7 += free;
        else if (daysToExpiry <= 30) buckets.d8to30 += free;
        else if (daysToExpiry <= 90) buckets.d31to90 += free;
        else buckets.d90plus += free;

        fefoLots.push({ lot, usable: free, daysToExpiry });
      }
    }

    // Sort FEFO: earliest expiry first
    fefoLots.sort((a, b) => a.daysToExpiry - b.daysToExpiry);

    // Apply discount uplift only if SKU has expiring/at-risk stock
    const upliftFactor = expiringQty > 0 ? 1 + Math.max(0, inputs.discountUpliftPct) / 100 : 1;
    const simulatedDailyDemand =
      baseDailyDemand !== null ? baseDailyDemand * upliftFactor : null;

    let skuAtRiskQty = 0;
    if (simulatedDailyDemand !== null && fefoLots.length > 0) {
      let consumedByEarlier = 0;
      for (const item of fefoLots) {
        const consumptionDays = item.daysToExpiry + 1; // today counts
        const totalDemandByExpiry = simulatedDailyDemand * consumptionDays;
        const consumable = Math.min(
          item.usable,
          Math.max(0, totalDemandByExpiry - consumedByEarlier)
        );
        const lotAtRisk = Math.max(0, item.usable - consumable);
        skuAtRiskQty += lotAtRisk;
        consumedByEarlier += consumable;
      }
    }

    totalAtRiskQty += skuAtRiskQty;
    const atRiskValue =
      simulatedDailyDemand !== null ? skuAtRiskQty * (product.price || 0) : null;
    if (atRiskValue !== null) {
      totalAtRiskValueSum += atRiskValue;
      hasAtRiskValue = true;
    }

    const stockCoverDays =
      simulatedDailyDemand !== null && simulatedDailyDemand > 0
        ? usableStock / simulatedDailyDemand
        : null;
    if (stockCoverDays !== null) {
      coverDaysSum += stockCoverDays;
      coverDaysCount += 1;
    }

    const effectiveSafety = inputs.safetyStock !== null ? inputs.safetyStock : null;
    const reorderPoint =
      baseDailyDemand !== null && inputs.leadTimeDays !== null && effectiveSafety !== null
        ? baseDailyDemand * Math.max(0, inputs.leadTimeDays) + Math.max(0, effectiveSafety)
        : null;

    const openPoQty = openPoBySku.get(product.id) || 0;
    const overdueSkuPoQty = overduePoBySku.get(product.id) || 0;
    const needsReorder =
      reorderPoint !== null ? usableStock + openPoQty <= reorderPoint : null;

    if (needsReorder !== null) {
      hasReorderEval = true;
      if (needsReorder) reorderSkusCount += 1;
    }

    skuSummaries.push({
      productId: product.id,
      productName: product.name,
      category: product.category,
      price: product.price || 0,
      dailyDemand: baseDailyDemand,
      simulatedDailyDemand,
      usableStock,
      expiredQty,
      expiringQty,
      atRiskQty: skuAtRiskQty,
      atRiskValue,
      unverifiedQty,
      openPoQty,
      overduePoQty: overdueSkuPoQty,
      reorderPoint,
      needsReorder,
      stockCoverDays,
    });
  }

  let title = "Inventory & expiry healthy";
  let reason = "No expired or at-risk stock detected within the selected window.";
  let tone: "danger" | "warning" | "healthy" = "healthy";

  if (totalExpiredQty > 0) {
    tone = "danger";
    title = "Block & Dispose Review";
    reason = `${totalExpiredQty} expired units detected. Block from picking and initiate disposal review.`;
  } else if (totalAtRiskQty > 0) {
    tone = "warning";
    title = "Prioritise, Transfer or Discount";
    reason = `${Math.round(totalAtRiskQty)} units are at risk of expiring before consumption.`;
  }

  if (hasReorderEval && reorderSkusCount > 0) {
    if (tone === "healthy") tone = "warning";
    reason += ` ${reorderSkusCount} SKU(s) are at or below reorder point — trigger replenishment.`;
  }

  return {
    totalExpiringQty,
    totalExpiredQty,
    totalUnverifiedQty,
    totalAtRiskQty,
    totalAtRiskValue: hasAtRiskValue ? totalAtRiskValueSum : null,
    avgStockCoverDays: coverDaysCount > 0 ? coverDaysSum / coverDaysCount : null,
    reorderSkusCount: hasReorderEval ? reorderSkusCount : null,
    overduePoCount,
    overduePoQty,
    skuSummaries,
    ageingBuckets: buckets,
    recommendation: { title, reason, tone },
  };
}
