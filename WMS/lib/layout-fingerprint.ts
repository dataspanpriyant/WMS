import type { Location, Lot, State } from "./wms.ts";

function warehouseFor(lot: Lot, locationsById: Map<string, Location>) {
  return lot.warehouse || locationsById.get(lot.location)?.warehouse;
}

export function layoutSourceFingerprint(state: Pick<State, "locations" | "lots" | "orders">, warehouseId: string) {
  const locations = state.locations.filter((location) => location.warehouse === warehouseId);
  const locationsById = new Map(state.locations.map((location) => [location.id, location]));
  const lotsById = new Map(state.lots.map((lot) => [lot.id, lot]));
  const lots = state.lots.filter((lot) => warehouseFor(lot, locationsById) === warehouseId && locationsById.has(lot.location));
  const orders = state.orders.filter((order) => order.warehouse === warehouseId || order.allocations?.some((allocation) => {
    const lot = lotsById.get(allocation.lot);
    return lot && warehouseFor(lot, locationsById) === warehouseId;
  }));
  return JSON.stringify({ warehouseId, locations, lots, orders });
}

