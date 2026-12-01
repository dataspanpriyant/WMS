import test from "node:test";
import assert from "node:assert/strict";
import { buildPlacementTableRows, distributeProductPicks, evaluatePlacementVerdict, estimatedPickMinutes, redoScenario, undoScenario } from "../lib/layout-placement-decision.ts";

const lots = [
  { id: "L1", product: "P1", location: "BIN-1", qty: 8, reserved: 2 },
  { id: "L2", product: "P1", location: "BIN-2", qty: 2, reserved: 0 },
  { id: "L3", product: "P2", location: "BIN-3", qty: 5, reserved: 0 },
];

test("product pick distribution helper supports display totals when bin allocation is known", () => {
  assert.deepEqual(distributeProductPicks(lots, { P1: 100, P2: 10 }), {
    "BIN-1": 75, "BIN-2": 25, "BIN-3": 10,
  });
  const afterPartialMove = [
    { ...lots[0], qty: 4, reserved: 2 },
    { ...lots[1], qty: 2 },
    { id: "L1:scenario:M1", product: "P1", location: "BIN-3", qty: 4, reserved: 0 },
    lots[2],
  ];
  assert.deepEqual(distributeProductPicks(afterPartialMove, { P1: 100, P2: 10 }), {
    "BIN-1": 25, "BIN-2": 25, "BIN-3": 60,
  });
});

test("decision order blocks first, reports missing data, and honors the 5 percent edge", () => {
  assert.equal(evaluatePlacementVerdict({ blockedReason: "Bin blocked", currentDistance: 100, proposedDistance: 50 }).verdict, "BLOCK");
  assert.equal(evaluatePlacementVerdict({ currentDistance: 0, proposedDistance: 0 }).verdict, "NO DATA");
  assert.equal(evaluatePlacementVerdict({ currentDistance: 100, proposedDistance: 95 }).verdict, "RECOMMEND");
  assert.equal(evaluatePlacementVerdict({ currentDistance: 100, proposedDistance: 95.01 }).verdict, "REVIEW");
  assert.equal(evaluatePlacementVerdict({ currentDistance: 100, proposedDistance: 100 }).verdict, "NOT RECOMMENDED");
  assert.equal(evaluatePlacementVerdict({ currentDistance: 100, proposedDistance: 101 }).verdict, "NOT RECOMMENDED");
});

test("pick time requires both conversion scale and walking-speed assumption", () => {
  assert.equal(estimatedPickMinutes(100, null, 50), null);
  assert.equal(estimatedPickMinutes(100, 2, null), null);
  assert.equal(estimatedPickMinutes(100, 2, 50), 4);
});

test("both products' pick shares follow the products through a swap", () => {
  const before = [
    { id: "A", product: "PA", location: "LEFT", qty: 4, reserved: 0 },
    { id: "B", product: "PB", location: "RIGHT", qty: 6, reserved: 0 },
  ];
  const after = [
    { ...before[0], location: "RIGHT" },
    { ...before[1], location: "LEFT" },
  ];
  assert.deepEqual(distributeProductPicks(before, { PA: 20, PB: 30 }), { LEFT: 20, RIGHT: 30 });
  assert.deepEqual(distributeProductPicks(after, { PA: 20, PB: 30 }), { RIGHT: 20, LEFT: 30 });
});

test("Undo and Redo restore the complete staged layout state", () => {
  const start = { moves: [], pickingPoint: "", dispatchPoint: "" };
  const changed = { moves: [{ id: "M1" }], pickingPoint: "PICK", dispatchPoint: "DOCK" };
  const undone = undoScenario(changed, [start], []);
  assert.deepEqual(undone.current, start);
  const redone = redoScenario(undone.current, undone.undo, undone.redo);
  assert.deepEqual(redone.current, changed);
});

test("export rows use the same product, route, units, verdict and reason as the staged table", () => {
  const move = { id: "M1", lotId: "L1", productId: "P1", from: "A/R1/B1", to: "A/R2/B1", quantity: 3 };
  const rows = buildPlacementTableRows([{ id: "M1", label: "Move", moves: [move] }], (id) => id === "P1" ? "Product One" : id, {
    M1: { verdict: "RECOMMEND", savedPct: 5, reason: "Estimated travel reduction is at least 5%." },
  });
  assert.deepEqual(rows[0], {
    key: "M1", actionId: "M1", action: "Move", product: "Product One", from: "A/R1/B1", to: "A/R2/B1", units: 3,
    verdict: "RECOMMEND", reason: "5% · Estimated travel reduction is at least 5%.",
  });
});


test("travel benefit is No data when product stock spans bins without pick split history", async () => {
  const { productTravelDistance } = await import("../lib/layout-placement-decision.ts");
  const locations = [
    { id: "BIN-1", capacity: 20 }, { id: "BIN-2", capacity: 20 }, { id: "PICK", capacity: 0 }, { id: "DISPATCH", capacity: 0 },
  ];
  const products = [{ id: "P1" }];
  const positions = { "BIN-1": { x: 0, y: 0 }, "BIN-2": { x: 5, y: 0 }, PICK: { x: 0, y: 1 }, DISPATCH: { x: 0, y: 2 } };
  assert.equal(productTravelDistance({ locations, lots: [lots[0], lots[1]], products, productPicks: { P1: 100 }, positions, pickingPoint: "PICK", dispatchPoint: "DISPATCH" }), null);
});
