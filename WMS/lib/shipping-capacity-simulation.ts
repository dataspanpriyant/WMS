import type { Order } from "./wms";

export type ShippingInputs = {
  warehouseScope: string;
  deliveryDateFilter: string;
  cityFilter: string;
  vehicleType: string;
  maxWeightKg: number;
  maxVolumeM3: number;
  vehiclesPerDate: number;
  costPerTrip: number;
  consolidationThresholdPct: number;
};

export type PackedVehicle = {
  vehicleIndex: number;
  deliveryDate: string;
  city: string;
  shipmentIds: string[];
  weightKg: number;
  volumeM3: number;
  weightPct: number;
  volumePct: number;
  loadPct: number;
  assigned: boolean;
};

export type ShippingSimulationResult = {
  totalPackedOrders: number;
  verifiedCount: number;
  unverifiedCount: number;
  unfitCount: number;
  unassignedCount: number;
  vehiclesNeededEstimate: number;
  assignedTrips: number;
  avgLoadPct: number | null;
  totalWeightKg: number;
  totalVolumeM3: number;
  totalCost: number | null;
  currentBaselineCost: number | null;
  vehicles: PackedVehicle[];
  consolidatableGroups: number;
  recommendation: {
    title: string;
    reason: string;
    tone: "danger" | "warning" | "healthy";
  };
};

/** Parses "LxWxH" in cm (e.g. "40x30x20" or "40*30*20") into cubic metres (m³). */
export function parseDimensionsCmToM3(dimensions?: string): number | null {
  if (!dimensions || !dimensions.trim()) return null;
  const parts = dimensions
    .trim()
    .toLowerCase()
    .split(/[x×*,]+/)
    .map((p) => Number(p.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n) || n <= 0)) {
    return null;
  }
  return (parts[0] * parts[1] * parts[2]) / 1_000_000;
}

export function simulateShippingCapacity(
  orders: Order[],
  inputs: ShippingInputs
): ShippingSimulationResult {
  const maxW = Math.max(0.001, inputs.maxWeightKg);
  const maxV = Math.max(0.000001, inputs.maxVolumeM3);

  const packedOrders = orders.filter((o) => {
    if (inputs.warehouseScope !== "ALL" && o.warehouse && o.warehouse !== inputs.warehouseScope) {
      return false;
    }
    if (o.status !== "Packed") return false;
    const dDate = o.delivery || "Unspecified";
    const city = o.shippingCity || "Unspecified";
    if (inputs.deliveryDateFilter !== "ALL" && dDate !== inputs.deliveryDateFilter) return false;
    if (inputs.cityFilter !== "ALL" && city !== inputs.cityFilter) return false;
    return true;
  });

  let unverifiedCount = 0;
  let unfitCount = 0;

  type VerifiedShipment = {
    id: string;
    deliveryDate: string;
    city: string;
    weightKg: number;
    volumeM3: number;
    sizeScore: number;
    vehicleNumber?: string;
  };

  const verified: VerifiedShipment[] = [];

  for (const o of packedOrders) {
    const w = Number(o.weight);
    const v = parseDimensionsCmToM3(o.dimensions);
    if (!Number.isFinite(w) || w <= 0 || v === null) {
      unverifiedCount += 1;
      continue;
    }
    if (w > maxW || v > maxV) {
      unfitCount += 1;
      continue;
    }
    verified.push({
      id: o.id,
      deliveryDate: o.delivery || "Unspecified",
      city: o.shippingCity || "Unspecified",
      weightKg: w,
      volumeM3: v,
      sizeScore: Math.max(w / maxW, v / maxV),
      vehicleNumber: o.vehicleNumber,
    });
  }

  // Group by deliveryDate + city
  const groups = new Map<string, VerifiedShipment[]>();
  for (const s of verified) {
    const key = `${s.deliveryDate}|||${s.city}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(s);
  }

  const vehicles: PackedVehicle[] = [];
  const usedVehiclesByDate = new Map<string, number>();
  let unassignedCount = 0;
  let consolidatableGroups = 0;

  for (const [key, list] of groups.entries()) {
    const [deliveryDate, city] = key.split("|||");
    // Largest-first (first-fit decreasing)
    list.sort((a, b) => b.sizeScore - a.sizeScore);

    const groupVehicles: PackedVehicle[] = [];
    for (const s of list) {
      let placed = false;
      for (const veh of groupVehicles) {
        if (veh.weightKg + s.weightKg <= maxW && veh.volumeM3 + s.volumeM3 <= maxV) {
          veh.shipmentIds.push(s.id);
          veh.weightKg += s.weightKg;
          veh.volumeM3 += s.volumeM3;
          veh.weightPct = (veh.weightKg / maxW) * 100;
          veh.volumePct = (veh.volumeM3 / maxV) * 100;
          veh.loadPct = Math.max(veh.weightPct, veh.volumePct);
          placed = true;
          break;
        }
      }
      if (!placed) {
        const usedOnDate = usedVehiclesByDate.get(deliveryDate) || 0;
        const assigned = usedOnDate < Math.max(0, inputs.vehiclesPerDate);
        if (assigned) {
          usedVehiclesByDate.set(deliveryDate, usedOnDate + 1);
        } else {
          unassignedCount += 1;
        }
        const wPct = (s.weightKg / maxW) * 100;
        const vPct = (s.volumeM3 / maxV) * 100;
        groupVehicles.push({
          vehicleIndex: vehicles.length + groupVehicles.length + 1,
          deliveryDate,
          city,
          shipmentIds: [s.id],
          weightKg: s.weightKg,
          volumeM3: s.volumeM3,
          weightPct: wPct,
          volumePct: vPct,
          loadPct: Math.max(wPct, vPct),
          assigned,
        });
      }
    }

    const lowLoadVehicles = groupVehicles.filter(
      (v) => v.loadPct < inputs.consolidationThresholdPct
    );
    if (lowLoadVehicles.length > 1) {
      consolidatableGroups += 1;
    }
    vehicles.push(...groupVehicles);
  }

  const assignedVehicles = vehicles.filter((v) => v.assigned);
  const assignedTrips = assignedVehicles.length;
  const totalWeightKg = verified.reduce((s, x) => s + x.weightKg, 0);
  const totalVolumeM3 = verified.reduce((s, x) => s + x.volumeM3, 0);
  const avgLoadPct =
    vehicles.length > 0
      ? vehicles.reduce((s, v) => s + v.loadPct, 0) / vehicles.length
      : null;

  const totalCost =
    vehicles.length > 0 ? assignedTrips * Math.max(0, inputs.costPerTrip) : null;

  const existingVehicleNumbers = new Set(
    packedOrders.map((o) => o.vehicleNumber?.trim()).filter(Boolean)
  );
  const currentBaselineCost =
    existingVehicleNumbers.size > 0
      ? existingVehicleNumbers.size * Math.max(0, inputs.costPerTrip)
      : null;

  let title = "No packed shipments";
  let reason = "No packed orders found in the selected scope.";
  let tone: "danger" | "warning" | "healthy" = "healthy";

  if (unfitCount > 0) {
    tone = "danger";
    title = "Block unfit shipments";
    reason = `${unfitCount} shipment(s) exceed ${inputs.vehicleType} limits (${maxW} kg / ${maxV} m³).`;
  } else if (unassignedCount > 0) {
    tone = "warning";
    title = "Add vehicle or trip";
    reason = `${unassignedCount} shipment(s) fit a vehicle but exceed available vehicles (${inputs.vehiclesPerDate}/date).`;
  } else if (vehicles.some((v) => v.loadPct < inputs.consolidationThresholdPct)) {
    tone = "warning";
    title = "Consolidate under-filled vehicles";
    reason = `Vehicle load is below ${inputs.consolidationThresholdPct}% for some date/city routes.`;
  } else if (vehicles.length > 0) {
    tone = "healthy";
    title = "Fleet capacity optimal";
    reason = `${vehicles.length} estimated vehicle(s) assigned at ${avgLoadPct?.toFixed(1)}% average load.`;
  }

  return {
    totalPackedOrders: packedOrders.length,
    verifiedCount: verified.length,
    unverifiedCount,
    unfitCount,
    unassignedCount,
    vehiclesNeededEstimate: vehicles.length,
    assignedTrips,
    avgLoadPct,
    totalWeightKg,
    totalVolumeM3,
    totalCost,
    currentBaselineCost,
    vehicles,
    consolidatableGroups,
    recommendation: { title, reason, tone },
  };
}
