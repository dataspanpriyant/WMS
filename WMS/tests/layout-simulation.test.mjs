import test from "node:test";
import assert from "node:assert/strict";
import { buildLayoutSimulation, classifyProducts, rackGridDistance } from "../lib/layout-simulation.ts";
import { execute, expectedZoneForProduct, seed } from "../lib/wms.ts";
import { layoutSourceFingerprint } from "../lib/layout-fingerprint.ts";

const now = Date.parse("2026-06-30T12:00:00.000Z");
const products = ["P1", "P2", "P3", "P4", "P5"].map((id) => ({ id, name: id, category: "General", barcode: id, minimum: 0, price: 0, promotion: "" }));
const location = (id, row, column, options = {}) => ({ id, warehouse: "W1", capacity: 100, kind: "Storage", zone: "A", rack: "R1", section: "S1", row, column, ...options });
function fixture(overrides = {}) {
  const locations = [
    location("PICK", 1, 1, { kind: "Pick face" }),
    location("SRC1", 1, 5),
    location("DST1", 1, 2),
    location("SRC2", 2, 5),
    location("DST2", 2, 2),
  ];
  const lots = [
    { id: "L1", product: "P1", batch: "B1", expiry: "2027-01-01", location: "SRC1", warehouse: "W1", qty: 20, reserved: 0 },
    { id: "L2", product: "P2", batch: "B2", expiry: "2027-01-01", location: "SRC2", warehouse: "W1", qty: 20, reserved: 0 },
  ];
  const orders = [
    { id: "O1", customer: "C", product: "P1", qty: 5, picked: 5, allocations: [{ lot: "L1", product: "P1", qty: 5 }], status: "Picked", assignee: "U", weight: 0, dimensions: "", material: "", courier: "", tracking: "", delivery: "", orderType: "Customer Order", warehouse: "W1", lines: [{ product: "P1", qty: 5, picked: 5, packed: 5 }], pickedAt: "2026-06-20T10:00:00.000Z", createdAt: "2026-06-20T09:00:00.000Z" },
    { id: "O2", customer: "C", product: "P2", qty: 3, picked: 3, allocations: [{ lot: "L2", product: "P2", qty: 3 }], status: "Picked", assignee: "U", weight: 0, dimensions: "", material: "", courier: "", tracking: "", delivery: "", orderType: "Customer Order", warehouse: "W1", lines: [{ product: "P2", qty: 3, picked: 3, packed: 3 }], pickedAt: "2026-06-21T10:00:00.000Z", createdAt: "2026-06-21T09:00:00.000Z" },
  ];
  return {
    products,
    warehouses: [{ id: "W1", name: "Warehouse One" }],
    locations,
    lots,
    orders,
    receipts: [],
    ...overrides,
  };
}

const simulate = (state, options = {}) => buildLayoutSimulation({ state, warehouseId: "W1", dateRangeDays: 30, slotsToReplan: 10, fastMovingPercent: 20, now, ...options });

test("classifies products by pick frequency with fast and medium shares", () => {
  const counts = new Map([["P1", 8], ["P2", 4], ["P3", 2], ["P4", 1]]);
  const classes = classifyProducts(products, counts, 20);
  assert.equal(classes.P1, "fast");
  assert.equal(classes.P2, "medium");
  assert.equal(classes.P3, "medium");
  assert.equal(classes.P4, "slow");
});

test("computes rack-grid distance only to a matching, recorded pick face", () => {
  const bins = [location("PICK", 1, 1, { kind: "Pick face" }), location("BIN", 3, 4)];
  assert.equal(rackGridDistance(bins[1], bins), 5);
  assert.equal(rackGridDistance({ ...bins[1], row: undefined }, bins), null);
  assert.equal(rackGridDistance({ ...bins[1], rack: "R2" }, bins), null);
});

test("recommends capacity-safe moves toward the pick face and computes travel saved", () => {
  const result = simulate(fixture());
  assert.equal(result.hasPickHistory, true);
  assert.ok(result.moves.some((move) => move.from === "SRC1" && move.to === "DST1"));
  assert.equal(result.travelSaved, 15);
  assert.equal(result.travelProposed, result.travelCurrent - 15);
});

test("never moves into a blocked, undersized, reserved, or wrong-kind destination", () => {
  const state = fixture();
  state.locations.find((item) => item.id === "DST1").blocked = true;
  state.locations.find((item) => item.id === "DST2").capacity = 10;
  state.lots.find((item) => item.id === "L1").reserved = 1;
  const result = simulate(state);
  assert.equal(result.moves.some((move) => move.productId === "P1"), false);
  assert.equal(result.moves.some((move) => move.to === "DST1" || move.to === "DST2"), false);
});

test("never exceeds the configured physical move limit", () => {
  const result = simulate(fixture(), { slotsToReplan: 1 });
  assert.ok(result.moves.length <= 1);
});

test("reports missing distance data without inventing travel values", () => {
  const state = fixture({ locations: [location("BIN", 1, 1)], lots: [], orders: [] });
  const result = simulate(state);
  assert.equal(result.averageDistancePerPick, null);
  assert.equal(result.travelSaved, null);
  assert.ok(result.limitations.some((item) => item.includes("No pick or order-line history")));
});

test("uses an explicitly reported order-frequency assumption when pick history is absent", () => {
  const state = fixture();
  state.orders = state.orders.map((order) => ({ ...order, pickedAt: undefined, lines: order.lines.map((line) => ({ ...line, picked: 0 })) }));
  const result = simulate(state);
  assert.equal(result.hasPickHistory, false);
  assert.equal(result.usedOrderVolumeAssumption, true);
  assert.ok(result.limitations.some((item) => item.includes("order-line frequency as a proxy")));
  assert.equal(result.travelSaved, null);
});

test("simulation is read-only", () => {
  const state = fixture();
  const before = structuredClone(state);
  simulate(state);
  assert.deepEqual(state, before);
});

function relocationFixture() {
  const state = seed();
  const warehouseId = "WH-NORTH";
  const product = state.products.find((item) => expectedZoneForProduct(item.name)) || state.products[0];
  const zone = expectedZoneForProduct(product.name) || "A";
  state.locations.push(
    { id: "SIM-PICK", warehouse: warehouseId, zone, rack: "SIM-R1", section: "SIM-S1", row: 1, column: 1, capacity: 100, kind: "Pick face" },
    { id: "SIM-SOURCE", warehouse: warehouseId, zone, rack: "SIM-R1", section: "SIM-S1", row: 1, column: 5, capacity: 100, kind: "Storage", assignedProduct: product.id },
    { id: "SIM-DESTINATION", warehouse: warehouseId, zone, rack: "SIM-R1", section: "SIM-S1", row: 1, column: 2, capacity: 100, kind: "Storage" },
  );
  state.lots.push({ id: "SIM-LOT", product: product.id, batch: "SIM-BATCH", expiry: "2027-01-01", location: "SIM-SOURCE", warehouse: warehouseId, qty: 10, reserved: 0 });
  return { state, warehouseId, product };
}

test("confirmed apply command relocates stock atomically and preserves quantity and reservations", () => {
  const { state, warehouseId, product } = relocationFixture();
  const before = structuredClone(state);
  const expectedFingerprint = layoutSourceFingerprint(state, warehouseId);
  const next = execute(state, {
    type: "applyLayoutMoves", warehouse: warehouseId, expectedFingerprint,
    moves: JSON.stringify([{ productId: product.id, from: "SIM-SOURCE", to: "SIM-DESTINATION", quantity: 10 }]),
  }, { id: "supervisor", name: "Supervisor", role: "Supervisor" });
  assert.equal(next.lots.find((lot) => lot.id === "SIM-LOT").location, "SIM-DESTINATION");
  assert.equal(next.lots.find((lot) => lot.id === "SIM-LOT").qty, 10);
  assert.equal(next.lots.find((lot) => lot.id === "SIM-LOT").reserved, 0);
  assert.equal(next.locations.find((location) => location.id === "SIM-SOURCE").assignedProduct, undefined);
  assert.equal(next.locations.find((location) => location.id === "SIM-DESTINATION").assignedProduct, product.id);
  assert.equal(state.lots.find((lot) => lot.id === "SIM-LOT").location, "SIM-SOURCE");
  assert.equal(next.events[0].action, "applyLayoutMoves");
  assert.equal(before.lots.find((lot) => lot.id === "SIM-LOT").location, "SIM-SOURCE");
});

test("apply command rejects stale plans, reserved stock, and unauthorized roles", () => {
  const { state, warehouseId, product } = relocationFixture();
  const move = JSON.stringify([{ productId: product.id, from: "SIM-SOURCE", to: "SIM-DESTINATION", quantity: 10 }]);
  const actor = { id: "supervisor", name: "Supervisor", role: "Supervisor" };
  assert.throws(() => execute(state, { type: "applyLayoutMoves", warehouse: warehouseId, expectedFingerprint: "stale", moves: move }, actor), /data changed/i);
  const reservedState = structuredClone(state);
  reservedState.lots.find((lot) => lot.id === "SIM-LOT").reserved = 1;
  assert.throws(() => execute(reservedState, { type: "applyLayoutMoves", warehouse: warehouseId, expectedFingerprint: layoutSourceFingerprint(reservedState, warehouseId), moves: move }, actor), /Reserved stock/);
  assert.throws(() => execute(state, { type: "applyLayoutMoves", warehouse: warehouseId, expectedFingerprint: layoutSourceFingerprint(state, warehouseId), moves: move }, { id: "operator", name: "Operator", role: "Operator" }), /cannot perform/i);
});
