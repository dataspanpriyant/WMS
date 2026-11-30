import { evaluatePlacement, type Location, type Lot, type Order, type Product, type State } from "./wms.ts";
import { layoutSourceFingerprint } from "./layout-fingerprint.ts";

export type MovementClass = "fast" | "medium" | "slow" | "unranked";
export type LayoutBin = {
  location: Location;
  quantity: number;
  reserved: number;
  freeCapacity: number;
  utilization: number;
  productIds: string[];
  classByProduct: Record<string, MovementClass>;
  picks: number;
  proposedPicks: number;
  proposedQuantity: number;
  distanceSteps: number | null;
  blocked: boolean;
  proposedProductIds: string[];
};
export type LayoutMove = {
  productId: string;
  productName: string;
  category: string;
  from: string;
  to: string;
  toRack: string;
  distanceSaved: number;
  picks: number;
  reason: string;
  quantity: number;
};
export type LayoutSimulation = {
  warehouseId: string;
  dateRangeDays: number;
  bins: LayoutBin[];
  moves: LayoutMove[];
  productNames: Record<string, string>;
  productClasses: Record<string, MovementClass>;
  pickCounts: Record<string, number>;
  hasPickHistory: boolean;
  usedOrderVolumeAssumption: boolean;
  travelCurrent: number | null;
  travelProposed: number | null;
  averageDistancePerPick: number | null;
  travelSaved: number | null;
  spaceUsed: number;
  totalCapacity: number;
  utilization: number | null;
  underusedBins: number;
  overfilledBins: number;
  missingDistanceBins: number;
  limitations: string[];
  sourceFingerprint: string;
};

type SimulationInput = {
  state: Pick<State, "products" | "warehouses" | "locations" | "lots" | "orders" | "receipts">;
  warehouseId: string;
  dateRangeDays: 30 | 60 | 90;
  slotsToReplan: number;
  fastMovingPercent: number;
  now?: number;
};

const validDate = (value?: string) => {
  if (!value) return Number.NaN;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
};

function lotWarehouse(lot: Lot, locationsById: Map<string, Location>) {
  return lot.warehouse || locationsById.get(lot.location)?.warehouse;
}

function sameRackGroup(left: Location, right: Location) {
  return left.warehouse === right.warehouse && left.zone === right.zone && left.rack === right.rack && (left.section || "") === (right.section || "");
}

export function rackGridDistance(location: Location, locations: Location[]): number | null {
  if (!Number.isFinite(location.row) || !Number.isFinite(location.column)) return null;
  const pickFaces = locations.filter((item) => item.kind === "Pick face" && sameRackGroup(item, location) && Number.isFinite(item.row) && Number.isFinite(item.column));
  if (!pickFaces.length) return null;
  return Math.min(...pickFaces.map((pickFace) => Math.abs((location.row as number) - (pickFace.row as number)) + Math.abs((location.column as number) - (pickFace.column as number))));
}

function pickedHistory(orders: Order[], lotsById: Map<string, Lot>, locationsById: Map<string, Location>, warehouseId: string, start: number, end: number) {
  const productFrequency = new Map<string, number>();
  const picksByLocationProduct = new Map<string, number>();
  let travelRecordsComplete = true;
  let pickLines = 0;
  for (const order of orders) {
    const at = validDate(order.pickedAt);
    if (!Number.isFinite(at) || at < start || at > end || (order.warehouse && order.warehouse !== warehouseId)) continue;
    for (const line of order.lines || []) {
      const picked = Math.max(0, Number(line.picked) || 0);
      if (!picked) continue;
      const allocations = (order.allocations || []).filter((item) => item.product === line.product);
      let remaining = picked;
      for (const allocation of allocations) {
        if (remaining <= 0) break;
        const lot = lotsById.get(allocation.lot);
        const location = lot && locationsById.get(lot.location);
        if (!lot || !location || lotWarehouse(lot, locationsById) !== warehouseId) continue;
        const allocatedPicks = Math.min(remaining, Math.max(0, Number(allocation.qty) || 0));
        if (allocatedPicks <= 0) continue;
        const key = `${location.id}\u0000${line.product}`;
        picksByLocationProduct.set(key, (picksByLocationProduct.get(key) || 0) + allocatedPicks);
        remaining -= allocatedPicks;
      }
      if (order.warehouse && order.warehouse !== warehouseId) continue;
      if (remaining > 0) {
        travelRecordsComplete = false;
        continue;
      }
      if (picked > 0 && allocations.some((allocation) => {
        const lot = lotsById.get(allocation.lot);
        return lot && lotWarehouse(lot, locationsById) === warehouseId;
      })) {
        productFrequency.set(line.product, (productFrequency.get(line.product) || 0) + 1);
        pickLines += 1;
      }
    }
  }
  return { productFrequency, picksByLocationProduct, hasPickHistory: pickLines > 0, travelRecordsComplete };
}

function fallbackOrderFrequency(orders: Order[], warehouseId: string, lotsById: Map<string, Lot>, locationsById: Map<string, Location>, start: number, end: number) {
  const counts = new Map<string, number>();
  for (const order of orders) {
    const createdAt = validDate(order.createdAt);
    if (!Number.isFinite(createdAt) || createdAt < start || createdAt > end || order.warehouse && order.warehouse !== warehouseId) continue;
    const orderInWarehouse = order.warehouse === warehouseId || (order.allocations || []).some((allocation) => {
      const lot = lotsById.get(allocation.lot);
      return lot && lotWarehouse(lot, locationsById) === warehouseId;
    });
    if (!orderInWarehouse) continue;
    for (const line of order.lines || []) if (line.qty > 0) counts.set(line.product, (counts.get(line.product) || 0) + 1);
  }
  return counts;
}

export function classifyProducts(products: Product[], frequency: Map<string, number>, fastPercent: number): Record<string, MovementClass> {
  const ranked = [...products].sort((left, right) => (frequency.get(right.id) || 0) - (frequency.get(left.id) || 0) || left.id.localeCompare(right.id));
  const fastCount = Math.ceil(ranked.length * Math.min(100, Math.max(0, fastPercent)) / 100);
  const mediumCount = Math.ceil(ranked.length * 0.3);
  return Object.fromEntries(ranked.map((product, index) => [product.id, index < fastCount ? "fast" : index < fastCount + mediumCount ? "medium" : "slow"]));
}

export function buildLayoutSimulation(input: SimulationInput): LayoutSimulation {
  const { state, warehouseId, dateRangeDays } = input;
  const now = input.now ?? Date.now();
  const start = now - dateRangeDays * 86400000;
  const locations = state.locations.filter((location) => location.warehouse === warehouseId);
  const locationsById = new Map(state.locations.map((location) => [location.id, location]));
  const lotsById = new Map(state.lots.map((lot) => [lot.id, lot]));
  const productsById = new Map(state.products.map((product) => [product.id, product]));
  const warehouseLots = state.lots.filter((lot) => lotWarehouse(lot, locationsById) === warehouseId && locationsById.has(lot.location));
  const history = pickedHistory(state.orders, lotsById, locationsById, warehouseId, start, now);
  const orderFrequency = history.hasPickHistory ? history.productFrequency : fallbackOrderFrequency(state.orders, warehouseId, lotsById, locationsById, start, now);
  const usedOrderVolumeAssumption = !history.hasPickHistory && orderFrequency.size > 0;
  const productClasses = classifyProducts(state.products, orderFrequency, input.fastMovingPercent);
  const picksByLocationProduct = history.picksByLocationProduct;
  const stockByLocation = new Map<string, { qty: number; reserved: number; productIds: Set<string> }>();
  for (const lot of warehouseLots) {
    const record = stockByLocation.get(lot.location) || { qty: 0, reserved: 0, productIds: new Set<string>() };
    record.qty += Math.max(0, Number(lot.qty) || 0);
    record.reserved += Math.max(0, Number(lot.reserved) || 0);
    if (lot.qty > 0) record.productIds.add(lot.product);
    stockByLocation.set(lot.location, record);
  }
  const bins: LayoutBin[] = locations.map((location) => {
    const stock = stockByLocation.get(location.id) || { qty: 0, reserved: 0, productIds: new Set<string>() };
    if (location.assignedProduct) stock.productIds.add(location.assignedProduct);
    const capacity = Math.max(0, Number(location.capacity) || 0);
    const quantity = stock.qty;
    const ids = [...stock.productIds];
    const picks = ids.reduce((sum, productId) => sum + (picksByLocationProduct.get(`${location.id}\u0000${productId}`) || 0), 0);
    return {
      location, quantity, reserved: stock.reserved, freeCapacity: Math.max(0, capacity - quantity),
      utilization: capacity ? quantity / capacity * 100 : 0, productIds: ids,
      classByProduct: Object.fromEntries(ids.map((id) => [id, productClasses[id] || "unranked"])),
      picks, proposedPicks: picks, proposedQuantity: quantity, distanceSteps: rackGridDistance(location, locations), blocked: Boolean(location.blocked), proposedProductIds: [...ids],
    };
  });
  const moves: LayoutMove[] = [];
  const travelCurrent = history.hasPickHistory && history.travelRecordsComplete
    ? bins.reduce((sum, bin) => sum + (bin.distanceSteps === null ? 0 : bin.picks * bin.distanceSteps), 0)
    : null;
  const travelHasMissingDistances = bins.some((bin) => bin.picks > 0 && bin.distanceSteps === null);
  const travelComplete = travelCurrent !== null && !travelHasMissingDistances;
  const candidates: { source: LayoutBin; destination: LayoutBin; productId: string; qty: number; picks: number; saved: number; benefit: number }[] = [];

  if (travelComplete) {
    for (const source of bins) {
      if (source.blocked || source.reserved > 0 || source.productIds.length !== 1 || source.quantity <= 0 || source.distanceSteps === null) continue;
      const productId = source.productIds[0];
      const product = productsById.get(productId);
      if (!product || productClasses[productId] !== "fast") continue;
      const sourceLot = warehouseLots.find((lot) => lot.location === source.location.id && lot.product === productId && lot.qty > 0);
      if (!sourceLot) continue;
      const picks = picksByLocationProduct.get(`${source.location.id}\u0000${productId}`) || 0;
      if (!picks) continue;
      for (const destination of bins) {
        if (destination === source || destination.blocked || destination.quantity || destination.reserved || destination.productIds.length || destination.location.capacity < source.quantity || destination.distanceSteps === null) continue;
        if (destination.location.kind !== source.location.kind || !sameRackGroup(destination.location, source.location)) continue;
        const placement = evaluatePlacement(state, { ...sourceLot, qty: source.quantity }, destination.location);
        if (placement.issue) continue;
        const saved = source.distanceSteps - destination.distanceSteps;
        if (saved > 0) candidates.push({ source, destination, productId, qty: source.quantity, picks, saved, benefit: picks * saved });
      }
    }
  }
  candidates.sort((left, right) => right.benefit - left.benefit || right.saved - left.saved || left.productId.localeCompare(right.productId));
  const movedProducts = new Set<string>();
  const usedSources = new Set<string>();
  const usedDestinations = new Set<string>();
  const maxMoves = Math.max(0, Math.floor(input.slotsToReplan));
  for (const candidate of candidates) {
    if (moves.length >= maxMoves || movedProducts.has(candidate.productId) || usedSources.has(candidate.source.location.id) || usedDestinations.has(candidate.destination.location.id)) continue;
    const product = productsById.get(candidate.productId)!;
    moves.push({
      productId: candidate.productId, productName: product.name, category: product.category, from: candidate.source.location.id, to: candidate.destination.location.id, toRack: candidate.destination.location.rack || candidate.destination.location.id,
      distanceSaved: candidate.saved, picks: candidate.picks, quantity: candidate.qty,
      reason: `Fast mover; ${candidate.saved} fewer rack-grid steps per pick near the recorded pick face.`,
    });
    candidate.source.proposedProductIds = candidate.source.proposedProductIds.filter((id) => id !== candidate.productId);
    candidate.source.proposedQuantity = Math.max(0, candidate.source.proposedQuantity - candidate.qty);
    candidate.source.proposedPicks = Math.max(0, candidate.source.proposedPicks - candidate.picks);
    candidate.destination.proposedProductIds = [candidate.productId];
    candidate.destination.proposedQuantity += candidate.qty;
    candidate.destination.proposedPicks += candidate.picks;
    candidate.destination.classByProduct[candidate.productId] = productClasses[candidate.productId];
    movedProducts.add(candidate.productId);
    usedSources.add(candidate.source.location.id);
    usedDestinations.add(candidate.destination.location.id);
  }

  const storageBins = bins.filter((bin) => (bin.location.zone || "").toUpperCase() !== "QUARANTINE");
  const spaceUsed = storageBins.reduce((sum, bin) => sum + bin.quantity, 0);
  const totalCapacity = storageBins.reduce((sum, bin) => sum + Math.max(0, Number(bin.location.capacity) || 0), 0);
  const travelSaved = travelComplete ? moves.reduce((sum, move) => sum + move.distanceSaved * move.picks, 0) : null;
  const travelProposed = travelComplete && travelCurrent !== null && travelSaved !== null ? travelCurrent - travelSaved : null;
  const totalPicksWithDistance = bins.reduce((sum, bin) => sum + (bin.distanceSteps === null ? 0 : bin.picks), 0);
  const averageDistancePerPick = travelComplete && totalPicksWithDistance ? travelCurrent! / totalPicksWithDistance : null;
  const limitations = [
    "Distance is a rack-grid-step estimate to recorded pick-face bins, not a measured walking route or dispatch distance.",
    "Product dimensions and weight limits are not recorded; placement recommendations enforce the existing product-zone rules plus known capacity, blocked, reservation, location-kind, and same-rack constraints.",
    "The source data has no immutable bin-pick event history. Pick counts use picked order lines and their recorded lot allocations with current lot locations.",
    "Pick and movement speeds are not recorded, so travel time savings cannot be calculated.",
  ];
  if (!locations.length) limitations.unshift("No locations are recorded for this warehouse.");
  if (!history.hasPickHistory && usedOrderVolumeAssumption) limitations.push("No picked order lines exist in this date range. Fast/medium/slow classes use order-line frequency as a proxy, with the fast-moving share treated as a user assumption; travel savings are unavailable.");
  if (!history.hasPickHistory && !usedOrderVolumeAssumption) limitations.push("No pick or order-line history exists in this date range. Entering a fast-moving share cannot identify specific products, so no product-placement recommendations are made.");
  if (travelHasMissingDistances) limitations.push("Some recorded picks cannot be assigned a rack-grid distance because their bins have no matching pick-face anchor with coordinates.");
  if (history.hasPickHistory && !history.travelRecordsComplete) limitations.push("Some picked quantities do not map to recorded lot allocations, so travel savings are withheld.");
  const sourceFingerprint = layoutSourceFingerprint(state, warehouseId);
  return {
    warehouseId, dateRangeDays, bins, moves, productNames: Object.fromEntries(state.products.map((product) => [product.id, product.name])), productClasses, pickCounts: Object.fromEntries(orderFrequency), hasPickHistory: history.hasPickHistory,
    usedOrderVolumeAssumption, travelCurrent: travelComplete ? travelCurrent : null, travelProposed, averageDistancePerPick,
    travelSaved, spaceUsed, totalCapacity, utilization: totalCapacity ? spaceUsed / totalCapacity * 100 : null,
    underusedBins: storageBins.filter((bin) => !bin.blocked && bin.quantity > 0 && bin.utilization < 25).length,
    overfilledBins: bins.filter((bin) => bin.quantity > Number(bin.location.capacity || 0)).length,
    missingDistanceBins: bins.filter((bin) => !bin.blocked && bin.distanceSteps === null).length,
    limitations, sourceFingerprint,
  };
}






