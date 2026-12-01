import type { Location, Lot, State } from "./wms";

type PurchaseOrder = State["purchaseOrders"][number];

export type CapacityBand = "Block" | "Critical" | "Warning" | "Healthy" | "Consolidate" | "No data";

export type CapacityThresholds = {
  block: number;       // > 100
  critical: number;    // > 90
  warning: number;     // >= 75
  healthyMin: number;  // >= 40
};

export const DEFAULT_CAPACITY_THRESHOLDS: CapacityThresholds = {
  block: 100,
  critical: 90,
  warning: 75,
  healthyMin: 40,
};

export type CapacityInputs = {
  warehouseScope: string;
  zoneFilter: string;
  rackFilter: string;
  periodDays: number;
  inboundQty: number;
  outboundQty: number;
  addedRacks: number;
  capacityPerAddedRack: number;
  thresholds: CapacityThresholds;
};

export type ZoneCapacitySummary = {
  zone: string;
  rackCount: number;
  usableCapacity: number;
  usedUnits: number;
  blockedUnits: number;
  currentPct: number | null;
  projectedPct: number | null;
  band: CapacityBand;
};

export type CapacityTrendPoint = {
  day: number;
  projectedPct: number | null;
  projectedUnits: number;
};

export type DaysToFullStatus = "Days" | "Full" | "Not filling" | "No data";

export type InboundPrefillResult = {
  inboundQty: number;
  overdueQty: number;
  overdueCount: number;
};

export type CapacitySimulationResult = {
  usableCapacity: number;
  projectedCapacity: number;
  usedUnits: number;
  blockedUnits: number;
  freeSpace: number;
  projectedUsedUnits: number;
  projectedFreeSpace: number;
  currentPct: number | null;
  projectedPct: number | null;
  dailyNetInflow: number | null;
  daysToFull: number | null;
  daysToFullStatus: DaysToFullStatus;
  outboundError: string | null;
  band: CapacityBand;
  criticalZonesCount: number;
  zoneSummaries: ZoneCapacitySummary[];
  trend: CapacityTrendPoint[];
  recommendation: {
    band: CapacityBand;
    title: string;
    reason: string;
  };
};

export function classifyCapacityBand(
  pct: number | null,
  thresholds: CapacityThresholds = DEFAULT_CAPACITY_THRESHOLDS
): CapacityBand {
  if (pct === null || !Number.isFinite(pct)) return "No data";
  if (pct > thresholds.block) return "Block";
  if (pct > thresholds.critical) return "Critical";
  if (pct >= thresholds.warning) return "Warning";
  if (pct >= thresholds.healthyMin) return "Healthy";
  return "Consolidate";
}

export function prefillInboundFromPOs(
  purchaseOrders: (PurchaseOrder & { expectedDate?: string })[],
  warehouseScope: string,
  periodDays: number,
  nowMs: number = Date.now()
): InboundPrefillResult {
  const horizonMs = Math.max(1, periodDays) * 86400000;
  let inboundQty = 0;
  let overdueQty = 0;
  let overdueCount = 0;

  for (const po of purchaseOrders) {
    if (warehouseScope !== "ALL" && po.warehouse && po.warehouse !== warehouseScope) continue;
    const status = (po.status || "") as string;
    if (status === "Closed" || status === "Draft" || status === "Cancelled") continue;

    let remaining = 0;
    if (po.lines && po.lines.length > 0) {
      for (const line of po.lines) {
        remaining += Math.max(0, (line.qty || 0) - (line.receivedQty || 0));
      }
    } else {
      remaining += Math.max(0, (po.qty || 0) - (po.receivedQty || 0));
    }

    if (remaining <= 0) continue;

    if (po.expectedDate) {
      const dueMs = Date.parse(po.expectedDate);
      if (!Number.isNaN(dueMs)) {
        if (dueMs < nowMs) {
          overdueQty += remaining;
          overdueCount += 1;
          continue;
        }
        if (dueMs > nowMs + horizonMs) continue;
      }
    }

    inboundQty += remaining;
  }

  return { inboundQty, overdueQty, overdueCount };
}

export function simulateCapacity(
  locations: Location[],
  lots: Lot[],
  inputs: CapacityInputs
): CapacitySimulationResult {
  const scopedLocations = locations.filter((loc) => {
    if (inputs.warehouseScope !== "ALL" && loc.warehouse !== inputs.warehouseScope) return false;
    if (inputs.zoneFilter !== "ALL" && (loc.zone || "General") !== inputs.zoneFilter) return false;
    if (inputs.rackFilter !== "ALL" && (loc.rack || "General") !== inputs.rackFilter) return false;
    return true;
  });

  const scopedLocIds = new Set(scopedLocations.map((l) => l.id));
  const usableLocations = scopedLocations.filter((l) => !l.blocked);
  const blockedLocIds = new Set(scopedLocations.filter((l) => l.blocked).map((l) => l.id));

  const usableCapacity = usableLocations.reduce((sum, l) => sum + Math.max(0, l.capacity || 0), 0);
  const addedCapacity = Math.max(0, inputs.addedRacks) * Math.max(0, inputs.capacityPerAddedRack);
  const projectedCapacity = usableCapacity + addedCapacity;

  let usedUnits = 0;
  let blockedUnits = 0;
  const usedByLocation = new Map<string, number>();

  for (const lot of lots) {
    if (!scopedLocIds.has(lot.location)) continue;
    const qty = Math.max(0, lot.qty || 0);
    if (blockedLocIds.has(lot.location)) {
      blockedUnits += qty;
    } else {
      usedUnits += qty;
      usedByLocation.set(lot.location, (usedByLocation.get(lot.location) || 0) + qty);
    }
  }

  const inbound = Math.max(0, inputs.inboundQty);
  const rawOutbound = Math.max(0, inputs.outboundQty);
  const maxOutbound = usedUnits + inbound;
  const outboundError =
    rawOutbound > maxOutbound
      ? `Outbound (${rawOutbound} units) cannot exceed used + inbound (${maxOutbound} units).`
      : null;
  const outbound = Math.min(rawOutbound, maxOutbound);
  const period = Math.max(1, inputs.periodDays);

  const projectedUsedUnits = Math.max(0, usedUnits + inbound - outbound);
  const freeSpace = Math.max(0, usableCapacity - usedUnits);
  const currentFreeInclAdded = projectedCapacity - usedUnits;
  const projectedFreeSpace = Math.max(0, projectedCapacity - projectedUsedUnits);

  const currentPct = usableCapacity > 0 ? (usedUnits / usableCapacity) * 100 : null;
  const projectedPct = projectedCapacity > 0 ? (projectedUsedUnits / projectedCapacity) * 100 : null;

  const dailyNetInflow = (inbound - outbound) / period;

  let daysToFullStatus: DaysToFullStatus = "No data";
  let daysToFull: number | null = null;
  if (projectedCapacity > 0) {
    if (currentFreeInclAdded <= 0) {
      daysToFullStatus = "Full";
    } else if (dailyNetInflow <= 0) {
      daysToFullStatus = "Not filling";
    } else {
      daysToFullStatus = "Days";
      daysToFull = currentFreeInclAdded / dailyNetInflow;
    }
  }

  const band = classifyCapacityBand(projectedPct, inputs.thresholds);

  // Zone breakdown
  const zonesMap = new Map<string, { racks: Set<string>; cap: number; used: number; blocked: number }>();
  for (const loc of scopedLocations) {
    const z = loc.zone || "General";
    if (!zonesMap.has(z)) {
      zonesMap.set(z, { racks: new Set(), cap: 0, used: 0, blocked: 0 });
    }
    const entry = zonesMap.get(z)!;
    if (loc.rack) entry.racks.add(loc.rack);
    if (loc.blocked) {
      entry.blocked += lots
        .filter((lot) => lot.location === loc.id)
        .reduce((s, lot) => s + Math.max(0, lot.qty || 0), 0);
    } else {
      entry.cap += Math.max(0, loc.capacity || 0);
      entry.used += usedByLocation.get(loc.id) || 0;
    }
  }

  const zoneSummaries: ZoneCapacitySummary[] = Array.from(zonesMap.entries()).map(([zone, data]) => {
    const zCurrentPct = data.cap > 0 ? (data.used / data.cap) * 100 : null;
    // Distribute net change proportionally to zone capacity if multiple zones
    const share = usableCapacity > 0 ? data.cap / usableCapacity : 0;
    const zProjectedUsed = Math.max(0, data.used + (inbound - outbound) * share);
    const zProjectedCap = data.cap + addedCapacity * share;
    const zProjectedPct = zProjectedCap > 0 ? (zProjectedUsed / zProjectedCap) * 100 : null;
    const zBand = classifyCapacityBand(zProjectedPct, inputs.thresholds);

    return {
      zone,
      rackCount: data.racks.size,
      usableCapacity: data.cap,
      usedUnits: data.used,
      blockedUnits: data.blocked,
      currentPct: zCurrentPct,
      projectedPct: zProjectedPct,
      band: zBand,
    };
  });

  const criticalZonesCount = zoneSummaries.filter(
    (z) => z.band === "Block" || z.band === "Critical"
  ).length;

  // 30-day Projected trend
  const trend: CapacityTrendPoint[] = [];
  for (let day = 0; day <= 30; day += 5) {
    const unitsAtDay = Math.max(0, usedUnits + dailyNetInflow * day);
    const pctAtDay = projectedCapacity > 0 ? (unitsAtDay / projectedCapacity) * 100 : null;
    trend.push({
      day,
      projectedPct: pctAtDay,
      projectedUnits: Math.round(unitsAtDay),
    });
  }

  // Recommendation with reason
  let title = "No capacity data available";
  let reason = "No usable locations found in the selected warehouse/zone scope.";

  if (band === "Block") {
    title = "Block inbound putaway";
    reason = `Projected utilisation reaches ${projectedPct?.toFixed(1)}% (> ${inputs.thresholds.block}%), exceeding usable capacity by ${Math.round(projectedUsedUnits - projectedCapacity)} units.`;
  } else if (band === "Critical") {
    title = "Critical: Reallocate or add space";
    reason = `Projected utilisation is ${projectedPct?.toFixed(1)}% (> ${inputs.thresholds.critical}%). Only ${projectedFreeSpace} units of free space remain.`;
  } else if (band === "Warning") {
    title = "Warning: Monitor inbound schedule";
    reason = `Projected utilisation is ${projectedPct?.toFixed(1)}% (${inputs.thresholds.warning}–${inputs.thresholds.critical}%). Plan overflow or outbound dispatch.`;
  } else if (band === "Healthy") {
    title = "Healthy capacity";
    reason = `Projected utilisation is ${projectedPct?.toFixed(1)}% (${inputs.thresholds.healthyMin}–${inputs.thresholds.warning}%), leaving ${projectedFreeSpace} units available.`;
  } else if (band === "Consolidate") {
    title = "Consolidate underused bins";
    reason = `Projected utilisation is ${projectedPct?.toFixed(1)}% (< ${inputs.thresholds.healthyMin}%). Consolidating partial bins can free racks.`;
  }

  return {
    usableCapacity,
    projectedCapacity,
    usedUnits,
    blockedUnits,
    freeSpace,
    projectedUsedUnits,
    projectedFreeSpace,
    currentPct,
    projectedPct,
    dailyNetInflow,
    daysToFull,
    daysToFullStatus,
    outboundError,
    band,
    criticalZonesCount,
    zoneSummaries,
    trend,
    recommendation: { band, title, reason },
  };
}
