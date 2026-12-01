import test from "node:test";
import assert from "node:assert/strict";
import {
  parseDimensionsCmToM3,
  simulateShippingCapacity,
} from "../lib/shipping-capacity-simulation.ts";

const baseInputs = {
  warehouseScope: "WH1",
  deliveryDateFilter: "ALL",
  cityFilter: "ALL",
  vehicleType: "Mini Van",
  maxWeightKg: 100,
  maxVolumeM3: 1,
  vehiclesPerDate: 2,
  costPerTrip: 1000,
  consolidationThresholdPct: 60,
};

test("empty orders returns No data", () => {
  const res = simulateShippingCapacity([], baseInputs);
  assert.equal(res.vehiclesNeededEstimate, 0);
  assert.equal(res.avgLoadPct, null);
  assert.equal(res.totalCost, null);
  assert.equal(res.currentBaselineCost, null);
});

test("unit conversion: 100x100x100 cm = 1 m3", () => {
  assert.equal(parseDimensionsCmToM3("100x100x100"), 1);
  assert.equal(parseDimensionsCmToM3("50x40x20"), 0.04);
  assert.equal(parseDimensionsCmToM3(""), null);
  assert.equal(parseDimensionsCmToM3("invalid"), null);
});

test("missing dimensions marked Unverified and excluded from packing", () => {
  const orders = [
    { id: "O1", warehouse: "WH1", status: "Packed", weight: 20, dimensions: "", delivery: "2026-12-05", shippingCity: "Mumbai" },
  ];
  const res = simulateShippingCapacity(orders, baseInputs);
  assert.equal(res.unverifiedCount, 1);
  assert.equal(res.verifiedCount, 0);
  assert.equal(res.vehiclesNeededEstimate, 0);
});

test("weight-limited and volume-limited packing + unfit shipment", () => {
  const orders = [
    { id: "O1", warehouse: "WH1", status: "Packed", weight: 60, dimensions: "50x50x50", delivery: "2026-12-05", shippingCity: "Mumbai" }, // 60kg, 0.125m3
    { id: "O2", warehouse: "WH1", status: "Packed", weight: 50, dimensions: "50x50x50", delivery: "2026-12-05", shippingCity: "Mumbai" }, // 50kg -> exceeds 100kg with O1 -> 2nd vehicle
    { id: "O3", warehouse: "WH1", status: "Packed", weight: 150, dimensions: "50x50x50", delivery: "2026-12-05", shippingCity: "Mumbai" }, // unfit (>100kg)
  ];
  const res = simulateShippingCapacity(orders, baseInputs);
  assert.equal(res.unfitCount, 1);
  assert.equal(res.vehiclesNeededEstimate, 2);
  assert.equal(res.assignedTrips, 2);
  assert.equal(res.totalCost, 2000);
});

test("no vehicles available marks shipments Unassigned", () => {
  const orders = [
    { id: "O1", warehouse: "WH1", status: "Packed", weight: 20, dimensions: "50x50x50", delivery: "2026-12-05", shippingCity: "Mumbai" },
  ];
  const res = simulateShippingCapacity(orders, { ...baseInputs, vehiclesPerDate: 0 });
  assert.equal(res.unassignedCount, 1);
  assert.equal(res.assignedTrips, 0);
  assert.equal(res.totalCost, 0);
});

test("date/city grouping and warehouse scope", () => {
  const orders = [
    { id: "O1", warehouse: "WH1", status: "Packed", weight: 20, dimensions: "50x50x50", delivery: "2026-12-05", shippingCity: "Mumbai" },
    { id: "O2", warehouse: "WH1", status: "Packed", weight: 20, dimensions: "50x50x50", delivery: "2026-12-05", shippingCity: "Pune" },
    { id: "O3", warehouse: "WH2", status: "Packed", weight: 20, dimensions: "50x50x50", delivery: "2026-12-05", shippingCity: "Mumbai" },
  ];
  const res = simulateShippingCapacity(orders, baseInputs);
  assert.equal(res.verifiedCount, 2);
  assert.equal(res.vehiclesNeededEstimate, 2); // Mumbai & Pune separate
});

test("total cost, current baseline (No data when missing), vehicles per date, and consolidation threshold", () => {
  const ordersNoBaseline = [
    { id: "O1", warehouse: "WH1", status: "Packed", weight: 20, dimensions: "50x50x50", delivery: "2026-12-05", shippingCity: "Mumbai" },
    { id: "O2", warehouse: "WH1", status: "Packed", weight: 20, dimensions: "50x50x50", delivery: "2026-12-06", shippingCity: "Mumbai" },
  ];
  // vehiclesPerDate = 1: each date gets 1 vehicle -> both assigned
  const res1 = simulateShippingCapacity(ordersNoBaseline, { ...baseInputs, vehiclesPerDate: 1 });
  assert.equal(res1.assignedTrips, 2);
  assert.equal(res1.totalCost, 2000);
  assert.equal(res1.currentBaselineCost, null);

  const ordersWithBaseline = [
    { id: "O1", warehouse: "WH1", status: "Packed", weight: 60, dimensions: "50x50x50", delivery: "2026-12-05", shippingCity: "Mumbai", vehicleNumber: "TRK-1" },
    { id: "O2", warehouse: "WH1", status: "Packed", weight: 50, dimensions: "50x50x50", delivery: "2026-12-05", shippingCity: "Mumbai", vehicleNumber: "TRK-2" },
  ];
  // 2 vehicles in same date/city: 60% and 50%. With threshold 70%, both < 70% -> consolidatableGroups = 1
  const res2 = simulateShippingCapacity(ordersWithBaseline, { ...baseInputs, consolidationThresholdPct: 70 });
  assert.equal(res2.currentBaselineCost, 2000);
  assert.equal(res2.consolidatableGroups, 1);
});
