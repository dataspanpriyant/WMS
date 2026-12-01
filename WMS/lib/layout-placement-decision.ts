import type { Location, Lot, Product } from "./wms.ts";
import type { ScenarioMove } from "./layout-scenario.ts";

export type PlacementVerdict = "BLOCK" | "NO DATA" | "RECOMMEND" | "REVIEW" | "NOT RECOMMENDED";
export type LayoutPoint = { x: number; y: number };
export type ScenarioSnapshot = { moves: ScenarioMove[]; pickingPoint: string; dispatchPoint: string };
export type PlacementAction = { id: string; label: string; moves: ScenarioMove[] };
export type PlacementDecision = { verdict: PlacementVerdict; savedPct: number | null; reason: string };

/**
 * Pick history is a product-level count. When a product occupies multiple bins,
 * split its picks in proportion to each bin's unreserved units. Therefore a
 * partial move carries the same proportional share of that product's picks.
 */
export function distributeProductPicks(lots: Lot[], productPicks: Record<string, number>) {
  const quantityByBin: Record<string, Record<string, number>> = {};
  for (const lot of lots) {
    const available = Math.max(0, lot.qty - lot.reserved);
    if (!available) continue;
    const byBin = quantityByBin[lot.product] ?? (quantityByBin[lot.product] = {});
    byBin[lot.location] = (byBin[lot.location] || 0) + available;
  }
  const picksByBin: Record<string, number> = {};
  for (const [productId, byBin] of Object.entries(quantityByBin)) {
    const total = Object.values(byBin).reduce((sum, qty) => sum + qty, 0);
    if (!total) continue;
    for (const [binId, qty] of Object.entries(byBin)) {
      picksByBin[binId] = (picksByBin[binId] || 0) + (productPicks[productId] || 0) * qty / total;
    }
  }
  return picksByBin;
}

export function productTravelDistance({
  locations, lots, products, productPicks, positions, pickingPoint, dispatchPoint,
}: {
  locations: Location[]; lots: Lot[]; products: Product[]; productPicks: Record<string, number>;
  positions: Record<string, LayoutPoint>; pickingPoint: string; dispatchPoint: string;
}): number | null {
  const pick = positions[pickingPoint], dispatch = positions[dispatchPoint];
  if (!pick || !dispatch || !Object.values(productPicks).some((count) => count > 0)) return null;
  // Pick records identify products but not the source lot/bin. With stock in
  // multiple bins, allocating picks proportionally would invent a split.
  const binsByProduct = new Map<string, Set<string>>();
  for (const lot of lots) {
    if (lot.qty <= lot.reserved) continue;
    const bins = binsByProduct.get(lot.product) ?? new Set<string>();
    bins.add(lot.location);
    binsByProduct.set(lot.product, bins);
  }
  if (Object.entries(productPicks).some(([id, picks]) => picks > 0 && (binsByProduct.get(id)?.size ?? 0) > 1)) return null;
  const picksByBin = distributeProductPicks(lots, productPicks);
  const locationById = new Map(locations.map((location) => [location.id, location]));
  const activeProducts = new Set(products.map((product) => product.id));
  const stockByProduct = new Map<string, number>();
  for (const lot of lots) stockByProduct.set(lot.product, (stockByProduct.get(lot.product) || 0) + Math.max(0, lot.qty - lot.reserved));
  for (const [productId, count] of Object.entries(productPicks)) {
    if (count > 0 && (!activeProducts.has(productId) || !stockByProduct.get(productId))) return null;
  }
  let total = 0;
  for (const [binId, count] of Object.entries(picksByBin)) {
    if (count <= 0) continue;
    const location = locationById.get(binId), point = positions[binId];
    if (!location || !point) return null;
    total += count * (Math.abs(point.x - pick.x) + Math.abs(point.y - pick.y) + Math.abs(point.x - dispatch.x) + Math.abs(point.y - dispatch.y));
  }
  return total;
}

export function evaluatePlacementVerdict({
  blockedReason, currentDistance, proposedDistance, threshold = 5,
}: { blockedReason?: string | null; currentDistance: number | null; proposedDistance: number | null; threshold?: number }) {
  if (blockedReason) return { verdict: "BLOCK" as const, savedPct: null, reason: blockedReason };
  if (currentDistance === null || proposedDistance === null || currentDistance <= 0) {
    return { verdict: "NO DATA" as const, savedPct: null, reason: "Pick history, both points, and bin coordinates are required to measure benefit." };
  }
  const savedPct = (currentDistance - proposedDistance) / currentDistance * 100;
  if (savedPct >= threshold) return { verdict: "RECOMMEND" as const, savedPct, reason: `Estimated travel reduction is at least ${threshold}%.` };
  if (savedPct > 0) return { verdict: "REVIEW" as const, savedPct, reason: `Estimated travel reduction is positive but below ${threshold}%.` };
  return { verdict: "NOT RECOMMENDED" as const, savedPct, reason: savedPct < 0 ? "Estimated travel distance increases." : "No estimated travel reduction." };
}

export function estimatedPickMinutes(distance: number | null, metresPerUnit: number | null, walkingSpeedMPerMin: number | null) {
  if (distance === null || metresPerUnit === null || walkingSpeedMPerMin === null || metresPerUnit <= 0 || walkingSpeedMPerMin <= 0) return null;
  return distance * metresPerUnit / walkingSpeedMPerMin;
}

export function undoScenario(current: ScenarioSnapshot, undo: ScenarioSnapshot[], redo: ScenarioSnapshot[]) {
  if (!undo.length) return null;
  return { current: undo.at(-1)!, undo: undo.slice(0, -1), redo: [...redo, current] };
}

export function redoScenario(current: ScenarioSnapshot, undo: ScenarioSnapshot[], redo: ScenarioSnapshot[]) {
  if (!redo.length) return null;
  return { current: redo.at(-1)!, undo: [...undo, current], redo: redo.slice(0, -1) };
}

export function buildPlacementTableRows(actions: PlacementAction[], productName: (id: string) => string, decisions: Record<string, PlacementDecision>) {
  return actions.flatMap((action) => {
    const decision = decisions[action.id];
    return action.moves.map((move) => ({
      key: move.id,
      actionId: action.id,
      action: action.label,
      product: productName(move.productId),
      from: move.from,
      to: move.to,
      units: move.quantity,
      verdict: (decisions[move.id] || decision)?.verdict || "NO DATA" as const,
      reason: (decisions[move.id] || decision)?.savedPct === null || (decisions[move.id] || decision)?.savedPct === undefined
        ? (decisions[move.id] || decision)?.reason || "No measurable benefit"
        : `${numberPct((decisions[move.id] || decision)!.savedPct!)} · ${(decisions[move.id] || decision)!.reason}`,
    }));
  });
}

function numberPct(value: number) { return `${Math.round(value * 10) / 10}%`; }
