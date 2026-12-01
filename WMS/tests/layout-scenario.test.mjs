import test from "node:test";
import assert from "node:assert/strict";
import { analyzePickHistory, applyScenarioMoves, routeDistance } from "../lib/layout-scenario.ts";

const locations = [
  { id: "A/R1/B1", warehouse: "W1", capacity: 10, kind: "Storage", zone: "A", rack: "R1" },
  { id: "A/R2/B1", warehouse: "W1", capacity: 8, kind: "Storage", zone: "A", rack: "R2" },
  { id: "A/R4/B1", warehouse: "W1", capacity: 8, kind: "Storage", zone: "A", rack: "R4" },
  { id: "B/R3/B1", warehouse: "W1", capacity: 8, kind: "Storage", zone: "B", rack: "R3", blocked: true },
];
const baseLots = [
  { id: "L1", product: "P1", batch: "B1", expiry: "2030-01-01", location: locations[0].id, warehouse: "W1", qty: 6, reserved: 2 },
  { id: "L2", product: "P1", batch: "B1", expiry: "2030-01-01", location: locations[1].id, warehouse: "W1", qty: 2, reserved: 0 },
];

test("scenario partial moves preserve reserved stock and never mutate live records", () => {
  const before = structuredClone(baseLots);
  const moved = applyScenarioMoves({ locations, lots: baseLots, products: [], orders: [] }, [{ id: "M1", lotId: "L1", productId: "P1", from: locations[0].id, to: "A/R4/B1", quantity: 4 }]);
  assert.equal(moved.find((lot) => lot.id === "L1").qty, 2);
  assert.equal(moved.find((lot) => lot.id === "L1").reserved, 2);
  assert.equal(moved.find((lot) => lot.id === "L1:scenario:M1").qty, 4);
  assert.deepEqual(baseLots, before);
});

test("scenario blocks unavailable bins, over-capacity and lot mixing", () => {
  const data = { locations, lots: baseLots, products: [], orders: [] };
  assert.throws(() => applyScenarioMoves(data, [{ id: "M", lotId: "L1", productId: "P1", from: locations[0].id, to: locations[3].id, quantity: 1 }]), /blocked/i);
  assert.throws(() => applyScenarioMoves(data, [{ id: "M", lotId: "L1", productId: "P1", from: locations[0].id, to: locations[1].id, quantity: 7 }]), /unreserved/i);
  const tight = locations.map((location) => location.id === locations[1].id ? { ...location, capacity: 5 } : location);
  assert.throws(() => applyScenarioMoves({ ...data, locations: tight }, [{ id: "M", lotId: "L1", productId: "P1", from: locations[0].id, to: locations[1].id, quantity: 4 }]), /capacity/i);
  const mixed = [...baseLots, { id: "L3", product: "P1", batch: "DIFFERENT", expiry: "2031-01-01", location: locations[1].id, qty: 1, reserved: 0 }];
  assert.throws(() => applyScenarioMoves({ ...data, lots: mixed }, [{ id: "M", lotId: "L1", productId: "P1", from: locations[0].id, to: locations[1].id, quantity: 1 }]), /batch|expiry/i);
});

test("staged capacity is recalculated before accepting the next move", () => {
  const lots = [...baseLots, { id: "L3", product: "P1", batch: "B1", expiry: "2030-01-01", location: locations[0].id, warehouse: "W1", qty: 5, reserved: 0 }];
  const data = { locations, lots, products: [], orders: [] };
  assert.throws(() => applyScenarioMoves(data, [
    { id: "M1", lotId: "L1", productId: "P1", from: locations[0].id, to: locations[2].id, quantity: 4 },
    { id: "M2", lotId: "L3", productId: "P1", from: locations[0].id, to: locations[2].id, quantity: 5 },
  ]), /capacity/i);
  assert.equal(lots.find((lot) => lot.id === "L1").location, locations[0].id);
  assert.equal(lots.find((lot) => lot.id === "L3").qty, 5);
});

test("swaps are atomic, capacity safe, and reject reserved stock", () => {
  const lots = [
    { id: "A", product: "PA", batch: "A", expiry: "2030", location: locations[0].id, qty: 5, reserved: 0 },
    { id: "B", product: "PB", batch: "B", expiry: "2030", location: locations[1].id, qty: 3, reserved: 0 },
  ];
  const group = "swap";
  const moves = [
    { id: "1", swapGroup: group, lotId: "A", productId: "PA", from: locations[0].id, to: locations[1].id, quantity: 5 },
    { id: "2", swapGroup: group, lotId: "B", productId: "PB", from: locations[1].id, to: locations[0].id, quantity: 3 },
  ];
  const result = applyScenarioMoves({ locations, lots, products: [], orders: [] }, moves);
  assert.equal(result.find((lot) => lot.id === "A").location, locations[1].id);
  assert.equal(result.find((lot) => lot.id === "B").location, locations[0].id);
  assert.equal(lots[0].location, locations[0].id);
  assert.throws(() => applyScenarioMoves({ locations, lots: [{ ...lots[0], reserved: 1 }, lots[1]], products: [], orders: [] }, moves), /reserved/i);
});

test("history only counts explicitly picked line allocations and labels confidence low", () => {
  const orders = [{ warehouse: "W1", pickedAt: "2026-11-20T12:00:00Z", lines: [{ product: "P1", qty: 9, picked: 3 }, { product: "P2", qty: 8, picked: 0 }], allocations: [{ product: "P1", lot: "L1", qty: 3 }] }];
  const history = analyzePickHistory(orders, "W1", new Date("2026-11-01"), new Date("2026-12-01"));
  assert.equal(history.records, 1);
  assert.equal(history.pickedUnits, 3);
  assert.equal(history.byProduct.P1, 3);
  assert.equal(history.byProduct.P2, undefined);
  assert.equal(history.confidence, "Low");
});

test("distance includes all racks and both selected map points", () => {
  const places = { "A/R1/B1": { x: 0, y: 0 }, "A/R2/B1": { x: 10, y: 0 }, "A/R4/B1": { x: 15, y: 2 }, "B/R3/B1": { x: 20, y: 4 } };
  const distance = routeDistance(locations, places, locations[0].id, locations[2].id, { "A/R2/B1": 2 });
  assert.equal(distance, 2 * (10 + 7));
  assert.equal(routeDistance(locations, {}, locations[0].id, locations[2].id, {}), null);
});
