import { expectedZoneForProduct, mapPlacementIssue, normalizeZone, type Location, type Lot, type Order, type Product, type Receipt } from "./wms.ts";

export type ScenarioMove = { id: string; lotId: string; productId: string; from: string; to: string; quantity: number; swapGroup?: string };
export type Point = { x: number; y: number };
export type ScenarioState = { moves: ScenarioMove[]; pickingPoint: string; dispatchPoint: string };
export type PickHistory = { records: number; pickedUnits: number; covered: number; total: number; undated: number; byProduct: Record<string, number>; confidence: "Low" | "Unavailable" };
export type ScenarioData = { locations: Location[]; lots: Lot[]; products: Product[]; orders: Order[]; receipts?: Receipt[] };

export function analyzePickHistory(orders: Order[], warehouse: string, from: Date, to: Date): PickHistory {
  let records = 0, pickedUnits = 0, total = 0, covered = 0, undated = 0;
  const byProduct: Record<string, number> = {};
  for (const order of orders) {
    if (order.warehouse && order.warehouse !== warehouse) continue;
    const pickedLines = order.lines.filter((line) => line.picked > 0);
    total += order.lines.length;
    if (!order.pickedAt) { undated += pickedLines.length; continue; }
    const date = new Date(order.pickedAt);
    if (Number.isNaN(date.valueOf()) || date < from || date > to) continue;
    for (const line of pickedLines) {
      records++;
      pickedUnits += line.picked;
      const allocations = order.allocations.filter((item) => item.product === line.product && item.qty > 0);
      const allocated = allocations.reduce((sum, item) => sum + item.qty, 0);
      if (allocated) {
        covered++;
        // Count only the allocation records explicitly linked to this product; no order-volume proxy.
        const credited = Math.min(line.picked, allocated);
        byProduct[line.product] = (byProduct[line.product] || 0) + credited;
      }
    }
  }
  return { records, pickedUnits, covered, total, undated, byProduct, confidence: records && covered === records && !undated ? "Low" : records ? "Low" : "Unavailable" };
}

export function applyScenarioMoves(data: ScenarioData, moves: ScenarioMove[]) {
  const lots = data.lots.map((lot) => ({ ...lot }));
  const completedSwaps = new Set<string>();
  const usedAt = (items: Lot[], locationId: string) => items.filter((lot) => lot.location === locationId).reduce((sum, lot) => sum + lot.qty, 0);
  const transferForSwap = (lot: Lot, move: ScenarioMove) => {
    if (move.quantity === lot.qty && lot.reserved === 0) lot.location = move.to;
    else { lot.qty -= move.quantity; lots.push({ ...lot, id: `${lot.id}:scenario:${move.id}`, location: move.to, qty: move.quantity, reserved: 0 }); }
  };
  for (const move of moves) {
    if (move.swapGroup) {
      if (completedSwaps.has(move.swapGroup)) continue;
      const pair = moves.filter((item) => item.swapGroup === move.swapGroup);
      if (pair.length !== 2) throw new Error("A swap requires two locations.");
      const [first, second] = pair;
      const firstLot = lots.find((lot) => lot.id === first.lotId), secondLot = lots.find((lot) => lot.id === second.lotId);
      const firstBin = data.locations.find((location) => location.id === first.to), secondBin = data.locations.find((location) => location.id === second.to);
      if (!firstLot || !secondLot || !firstBin || !secondBin || firstLot.location !== first.from || secondLot.location !== second.from) throw new Error("Swap source data is no longer valid.");
      if (first.quantity <= 0 || second.quantity <= 0 || first.quantity > firstLot.qty - firstLot.reserved || second.quantity > secondLot.qty - secondLot.reserved) throw new Error("Swap quantity exceeds unreserved stock; reserved quantities stay in their bins.");
      if (firstBin.blocked || secondBin.blocked) throw new Error("Blocked bins cannot receive a swap.");
      if (firstBin.warehouse !== secondBin.warehouse) throw new Error("Cross-warehouse swaps are not supported.");
      if (firstBin.zone === "QUARANTINE" || secondBin.zone === "QUARANTINE") throw new Error("Quarantine bins cannot receive a swap.");
      const firstBinLots = lots.filter((lot) => lot.location === firstBin.id && lot.qty > 0), secondBinLots = lots.filter((lot) => lot.location === secondBin.id && lot.qty > 0);
      if (firstBinLots.length !== 1 || secondBinLots.length !== 1) throw new Error("Swap requires one lot per bin so batch assignments remain intact.");
      if (usedAt(lots, firstBin.id) - second.quantity + first.quantity > firstBin.capacity || usedAt(lots, secondBin.id) - first.quantity + second.quantity > secondBin.capacity) throw new Error("Swap would exceed a destination bin capacity.");
      if ((firstBin.assignedProduct && firstBin.assignedProduct !== secondLot.product) || (secondBin.assignedProduct && secondBin.assignedProduct !== firstLot.product)) throw new Error("A destination bin is assigned to a different product.");
      const firstExpected = expectedZoneForProduct(data.products.find((product) => product.id === secondLot.product)?.name || "");
      const secondExpected = expectedZoneForProduct(data.products.find((product) => product.id === firstLot.product)?.name || "");
      if ((firstExpected && normalizeZone(firstExpected) !== normalizeZone(firstBin.zone || "")) || (secondExpected && normalizeZone(secondExpected) !== normalizeZone(secondBin.zone || ""))) throw new Error("Swap would place a product outside its assigned zone.");
      transferForSwap(firstLot, first); transferForSwap(secondLot, second); completedSwaps.add(move.swapGroup); continue;
    }
    const source = lots.find((lot) => lot.id === move.lotId);
    const target = data.locations.find((location) => location.id === move.to);
    const sourceLocation = data.locations.find((location) => location.id === move.from);
    if (!source || !target || !sourceLocation || source.location !== move.from) throw new Error("The source or destination changed. Reset and refresh the scenario.");
    if (move.quantity <= 0 || move.quantity > source.qty - source.reserved) throw new Error("Move quantity exceeds unreserved stock.");
    if (target.blocked) throw new Error("This bin is blocked and cannot receive stock.");
    if (target.warehouse !== sourceLocation.warehouse) throw new Error("Cross-warehouse moves are not supported in this scenario.");
    const stock = lots.filter((lot) => lot.location === target.id && lot.qty > 0);
    if (stock.some((lot) => lot.product !== source.product)) throw new Error("This bin is assigned to a different product.");
    if (stock.some((lot) => lot.product === source.product && (lot.batch !== source.batch || lot.expiry !== source.expiry))) throw new Error("Batch or expiry mixing is not allowed in this bin.");
    if (target.assignedProduct && target.assignedProduct !== source.product) throw new Error("This bin is assigned to a different product.");
    const ruleIssue = mapPlacementIssue({ locations: data.locations, lots, products: data.products, receipts: data.receipts || [] }, source, target);
    if (ruleIssue) throw new Error(ruleIssue);
    const used = stock.reduce((sum, lot) => sum + lot.qty, 0);
    if (used + move.quantity > target.capacity) throw new Error(`Over capacity: only ${Math.max(0, target.capacity - used)} units fit.`);
    if (move.to === move.from) throw new Error("Choose a different destination bin.");
    if (move.quantity === source.qty && source.reserved === 0) source.location = move.to;
    else {
      source.qty -= move.quantity;
      lots.push({ ...source, id: `${source.id}:scenario:${move.id}`, location: move.to, qty: move.quantity, reserved: 0 });
    }
  }
  return lots;
}

export function routeDistance(locations: Location[], positions: Record<string, Point>, picking: string, dispatch: string, picks: Record<string, number>) {
  const pick = positions[picking], dispatchPoint = positions[dispatch];
  if (!pick || !dispatchPoint || !Object.values(picks).some((count) => count > 0)) return null;
  let total = 0;
  for (const location of locations) {
    const point = positions[location.id];
    if (!point) return null;
    total += (picks[location.id] || 0) * (Math.abs(point.x - pick.x) + Math.abs(point.y - pick.y) + Math.abs(point.x - dispatchPoint.x) + Math.abs(point.y - dispatchPoint.y));
  }
  return total;
}

export function changedLocationIds(moves: ScenarioMove[]) { return new Set(moves.flatMap((move) => [move.from, move.to])); }
