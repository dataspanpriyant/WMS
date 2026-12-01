import type { Lot, Order, Product } from "./wms";

export type OrderLoadBand = "Overload" | "Warning" | "OK" | "No capacity" | "No data";

export type OrderVolumeThresholds = {
  overload: number; // > 100
  warning: number;  // >= 85
};

export const DEFAULT_ORDER_THRESHOLDS: OrderVolumeThresholds = {
  overload: 100,
  warning: 85,
};

export type OrderVolumeInputs = {
  warehouseScope: string;
  growthPct: number;
  historyWindowDays: number;
  forecastPeriodDays: number;
  pickers: number | null;
  shiftHoursPerDay: number | null;
  productivePct: number;
  pickRatePerHour: number | null;
  thresholds: OrderVolumeThresholds;
};

export type SkuShortageItem = {
  productId: string;
  productName: string;
  skuUnitsPerDay: number;
  forecastDemandUnits: number;
  usableStockUnits: number;
  shortageUnits: number;
};

export type OrderVolumeResult = {
  validOrdersCount: number;
  avgLinesPerOrder: number;
  baseOrdersPerDay: number;
  simulatedOrdersPerDay: number;
  baseDemandLinesPerDay: number;
  demandLinesPerDay: number;
  hoursPerPicker: number;
  capacityLinesPerDay: number;
  baseLoadPct: number | null;
  loadPct: number | null;
  baseBacklogLinesPerDay: number;
  backlogLinesPerDay: number;
  pickersNeeded: number | null;
  band: OrderLoadBand;
  topShortageSkus: SkuShortageItem[];
  totalShortageSkus: number;
  recommendation: {
    band: OrderLoadBand;
    title: string;
    reason: string;
  };
};

export function classifyOrderLoadBand(
  loadPct: number | null,
  demandLinesPerDay: number,
  capacityLinesPerDay: number | null,
  validOrdersCount: number = 1,
  thresholds: OrderVolumeThresholds = DEFAULT_ORDER_THRESHOLDS
): OrderLoadBand {
  if (validOrdersCount === 0) return "No data";
  if (capacityLinesPerDay === null) return "No data";
  if (capacityLinesPerDay <= 0 && demandLinesPerDay > 0) return "No capacity";
  if (loadPct === null || !Number.isFinite(loadPct)) return "No data";
  if (loadPct > thresholds.overload) return "Overload";
  if (loadPct >= thresholds.warning) return "Warning";
  return "OK";
}

export function simulateOrderVolume(
  orders: Order[],
  lots: Lot[],
  products: Product[],
  inputs: OrderVolumeInputs,
  nowMs: number = Date.now()
): OrderVolumeResult {
  const windowDays = Math.max(1, inputs.historyWindowDays);
  const forecastDays = Math.max(1, inputs.forecastPeriodDays);
  const windowStartMs = nowMs - windowDays * 86400000;

  const validOrders = orders.filter((order) => {
    if (inputs.warehouseScope !== "ALL" && order.warehouse && order.warehouse !== inputs.warehouseScope) {
      return false;
    }
    const status = (order.status || "").toLowerCase();
    if (status === "cancelled" || status === "draft") return false;

    const dateStr = order.createdAt || order.pickedAt;
    if (dateStr) {
      const ms = Date.parse(dateStr);
      if (!Number.isNaN(ms) && ms < windowStartMs) return false;
    }
    return true;
  });

  const validOrdersCount = validOrders.length;
  const totalLines = validOrders.reduce(
    (sum, o) => sum + (o.lines && o.lines.length > 0 ? o.lines.length : 1),
    0
  );
  const avgLinesPerOrder = validOrdersCount > 0 ? totalLines / validOrdersCount : 0;

  // Calendar days used (no work calendar in state)
  const baseOrdersPerDay = validOrdersCount / windowDays;
  const growthFactor = 1 + inputs.growthPct / 100;
  const simulatedOrdersPerDay = Math.max(0, baseOrdersPerDay * growthFactor);

  const baseDemandLinesPerDay = baseOrdersPerDay * avgLinesPerOrder;
  const demandLinesPerDay = simulatedOrdersPerDay * avgLinesPerOrder;

  const hasCapacityInputs =
    inputs.pickers !== null &&
    inputs.shiftHoursPerDay !== null &&
    inputs.pickRatePerHour !== null;

  const hoursPerPicker =
    inputs.shiftHoursPerDay !== null
      ? Math.max(0, inputs.shiftHoursPerDay) * (Math.max(0, inputs.productivePct) / 100)
      : 0;
  const linesPerPickerPerDay =
    inputs.pickRatePerHour !== null ? hoursPerPicker * Math.max(0, inputs.pickRatePerHour) : 0;
  const capacityLinesPerDay = hasCapacityInputs
    ? Math.max(0, inputs.pickers!) * linesPerPickerPerDay
    : 0;

  const baseLoadPct =
    hasCapacityInputs && capacityLinesPerDay > 0
      ? (baseDemandLinesPerDay / capacityLinesPerDay) * 100
      : null;
  const loadPct =
    validOrdersCount > 0 && hasCapacityInputs && capacityLinesPerDay > 0
      ? (demandLinesPerDay / capacityLinesPerDay) * 100
      : null;

  const baseBacklogLinesPerDay = hasCapacityInputs
    ? Math.max(0, baseDemandLinesPerDay - capacityLinesPerDay)
    : 0;
  const backlogLinesPerDay = hasCapacityInputs
    ? Math.max(0, demandLinesPerDay - capacityLinesPerDay)
    : 0;

  const pickersNeeded =
    validOrdersCount > 0 && hasCapacityInputs && linesPerPickerPerDay > 0
      ? Math.ceil(demandLinesPerDay / linesPerPickerPerDay)
      : null;

  const band = classifyOrderLoadBand(
    loadPct,
    demandLinesPerDay,
    hasCapacityInputs ? capacityLinesPerDay : null,
    validOrdersCount,
    inputs.thresholds
  );

  // SKU shortage calculation (units): exclude expired stock; do not double-count reservations
  const skuOrderedUnits = new Map<string, number>();
  for (const order of validOrders) {
    if (order.lines && order.lines.length > 0) {
      for (const line of order.lines) {
        skuOrderedUnits.set(
          line.product,
          (skuOrderedUnits.get(line.product) || 0) + Math.max(0, line.qty || 0)
        );
      }
    } else if (order.product) {
      skuOrderedUnits.set(
        order.product,
        (skuOrderedUnits.get(order.product) || 0) + Math.max(0, order.qty || 0)
      );
    }
  }

  const usableStockBySku = new Map<string, number>();
  for (const lot of lots) {
    if (inputs.warehouseScope !== "ALL" && lot.warehouse && lot.warehouse !== inputs.warehouseScope) {
      continue;
    }
    if (lot.expiry) {
      const expMs = Date.parse(lot.expiry);
      if (!Number.isNaN(expMs) && expMs < nowMs) continue; // exclude expired
    }
    const freeUnits = Math.max(0, (lot.qty || 0) - (lot.reserved || 0));
    usableStockBySku.set(lot.product, (usableStockBySku.get(lot.product) || 0) + freeUnits);
  }

  const productNameMap = new Map(products.map((p) => [p.id, p.name]));
  const shortageItems: SkuShortageItem[] = [];

  for (const [productId, orderedUnits] of skuOrderedUnits.entries()) {
    const skuUnitsPerDay = orderedUnits / windowDays;
    const forecastDemandUnits = Math.max(0, skuUnitsPerDay * growthFactor * forecastDays);
    const usableStockUnits = usableStockBySku.get(productId) || 0;
    const shortageUnits = Math.max(0, forecastDemandUnits - usableStockUnits);

    if (shortageUnits > 0) {
      shortageItems.push({
        productId,
        productName: productNameMap.get(productId) || productId,
        skuUnitsPerDay,
        forecastDemandUnits,
        usableStockUnits,
        shortageUnits,
      });
    }
  }

  shortageItems.sort((a, b) => b.shortageUnits - a.shortageUnits);
  const topShortageSkus = shortageItems.slice(0, 5);

  let title = "No data";
  let reason =
    validOrdersCount === 0
      ? "No valid orders found in the selected warehouse and history window."
      : "Enter pickers, shift hours, and pick rate to calculate capacity and load.";

  if (band === "No capacity") {
    title = "No picking capacity";
    reason = `Demand is ${demandLinesPerDay.toFixed(1)} lines/day but picking capacity is 0. Add pickers, shift hours, or pick rate.`;
  } else if (band === "Overload") {
    title = "Add pickers or shift hours";
    reason = `Load is ${loadPct?.toFixed(1)}% (> ${inputs.thresholds.overload}%), creating ${backlogLinesPerDay.toFixed(1)} backlog lines/day. ${pickersNeeded ?? 0} pickers needed.`;
  } else if (band === "Warning") {
    title = "Warning: Near capacity limit";
    reason = `Load is ${loadPct?.toFixed(1)}% (${inputs.thresholds.warning}–${inputs.thresholds.overload}%). Monitor queue or prepare overtime.`;
  } else if (band === "OK") {
    title = "Capacity OK";
    reason = `Load is ${loadPct?.toFixed(1)}% (< ${inputs.thresholds.warning}%) with 0 backlog lines/day.`;
  }

  if (shortageItems.length > 0 && band !== "No data") {
    reason += ` ${shortageItems.length} SKU(s) have projected stock shortage — replenish.`;
  }

  return {
    validOrdersCount,
    avgLinesPerOrder,
    baseOrdersPerDay,
    simulatedOrdersPerDay,
    baseDemandLinesPerDay,
    demandLinesPerDay,
    hoursPerPicker,
    capacityLinesPerDay,
    baseLoadPct,
    loadPct,
    baseBacklogLinesPerDay,
    backlogLinesPerDay,
    pickersNeeded,
    band,
    topShortageSkus,
    totalShortageSkus: shortageItems.length,
    recommendation: { band, title, reason },
  };
}
