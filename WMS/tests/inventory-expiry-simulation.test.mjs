import test from "node:test";
import assert from "node:assert/strict";
import { simulateInventoryExpiry } from "../lib/inventory-expiry-simulation.ts";

const now = Date.parse("2026-12-01T00:00:00Z");

const products = [
  { id: "P1", name: "Milk", category: "Dairy", barcode: "1", minimum: 10, price: 50, promotion: "", productType: "Perishable", expiryTracking: true },
  { id: "P2", name: "Steel Bolt", category: "Hardware", barcode: "2", minimum: 5, price: 10, promotion: "", productType: "Non-perishable", expiryTracking: false },
];

const orders = [
  {
    id: "O1",
    warehouse: "WH1",
    status: "Dispatched",
    createdAt: "2026-11-26T00:00:00Z",
    lines: [{ product: "P1", qty: 50, picked: 50, packed: 50 }], // 50 / 10 days = 5/day
  },
  {
    id: "O2",
    warehouse: "WH1",
    status: "Cancelled",
    createdAt: "2026-11-26T00:00:00Z",
    lines: [{ product: "P1", qty: 100, picked: 0, packed: 0 }],
  },
  {
    id: "O3",
    warehouse: "WH1",
    status: "Draft",
    createdAt: "2026-11-26T00:00:00Z",
    lines: [{ product: "P1", qty: 100, picked: 0, packed: 0 }],
  },
  {
    id: "O4",
    warehouse: "WH2",
    status: "Dispatched",
    createdAt: "2026-11-26T00:00:00Z",
    lines: [{ product: "P1", qty: 200, picked: 200, packed: 200 }],
  },
];

test("FEFO with 2+ lots (daysToExpiry + 1), expired lot, and unverified lot", () => {
  // L1 expires Dec 5 -> 4 + 1 = 5 days * 5/d = 25 consumable, 5 at risk.
  // L2 expires Dec 11 -> 10 + 1 = 11 days * 5/d = 55 - 25 = 30 consumable, 10 at risk.
  const lots = [
    { id: "L1", product: "P1", batch: "B1", expiry: "2026-12-05T00:00:00Z", location: "LOC1", warehouse: "WH1", qty: 30, reserved: 0 },
    { id: "L2", product: "P1", batch: "B2", expiry: "2026-12-11T00:00:00Z", location: "LOC1", warehouse: "WH1", qty: 40, reserved: 0 },
    { id: "L3", product: "P1", batch: "B3", expiry: "2026-11-20T00:00:00Z", location: "LOC1", warehouse: "WH1", qty: 15, reserved: 0 }, // expired
    { id: "L4", product: "P1", batch: "B4", expiry: "", location: "LOC1", warehouse: "WH1", qty: 10, reserved: 0 }, // unverified
  ];

  const res = simulateInventoryExpiry(products, lots, orders, [], {
    warehouseScope: "WH1",
    skuFilter: "P1",
    categoryFilter: "ALL",
    batchFilter: "ALL",
    historyWindowDays: 10,
    expiryWindowDays: 30,
    leadTimeDays: 2,
    safetyStock: 10,
    discountUpliftPct: 0,
    dailyDemandOverride: null,
  }, now);

  assert.equal(res.totalExpiredQty, 15);
  assert.equal(res.totalUnverifiedQty, 10);
  assert.equal(res.totalAtRiskQty, 15); // 5 + 10
  assert.equal(res.totalAtRiskValue, 750); // 15 * 50
});

test("expires today counts 1 day of consumption (daysToExpiry + 1)", () => {
  const lots = [
    { id: "L1", product: "P1", batch: "B1", expiry: "2026-12-01T00:00:00Z", location: "LOC1", warehouse: "WH1", qty: 8, reserved: 0 },
  ];

  const res = simulateInventoryExpiry(products, lots, orders, [], {
    warehouseScope: "WH1",
    skuFilter: "P1",
    categoryFilter: "ALL",
    batchFilter: "ALL",
    historyWindowDays: 10,
    expiryWindowDays: 30,
    leadTimeDays: 2,
    safetyStock: 10,
    discountUpliftPct: 0,
    dailyDemandOverride: null,
  }, now);

  // 5/day * (0 + 1) = 5 consumable -> 8 - 5 = 3 at risk
  assert.equal(res.totalExpiredQty, 0);
  assert.equal(res.totalExpiringQty, 8);
  assert.equal(res.totalAtRiskQty, 3);
});

test("non-expiry products are excluded from expiry risk", () => {
  const lots = [
    { id: "L5", product: "P2", batch: "B5", expiry: "2020-01-01T00:00:00Z", location: "LOC1", warehouse: "WH1", qty: 100, reserved: 0 },
  ];

  const res = simulateInventoryExpiry(products, lots, orders, [], {
    warehouseScope: "WH1",
    skuFilter: "P2",
    categoryFilter: "ALL",
    batchFilter: "ALL",
    historyWindowDays: 10,
    expiryWindowDays: 30,
    leadTimeDays: 2,
    safetyStock: 5,
    discountUpliftPct: 0,
    dailyDemandOverride: 5,
  }, now);

  assert.equal(res.totalExpiredQty, 0);
  assert.equal(res.totalExpiringQty, 0);
  assert.equal(res.totalAtRiskQty, 0);
});

test("no order history returns No data for demand, cover days, and reorder", () => {
  const lots = [
    { id: "L1", product: "P1", batch: "B1", expiry: "2026-12-10T00:00:00Z", location: "LOC1", warehouse: "WH1", qty: 20, reserved: 0 },
  ];

  const res = simulateInventoryExpiry(products, lots, [], [], {
    warehouseScope: "WH1",
    skuFilter: "P1",
    categoryFilter: "ALL",
    batchFilter: "ALL",
    historyWindowDays: 10,
    expiryWindowDays: 30,
    leadTimeDays: 2,
    safetyStock: 10,
    discountUpliftPct: 0,
    dailyDemandOverride: null,
  }, now);

  assert.equal(res.avgStockCoverDays, null);
  assert.equal(res.reorderSkusCount, null);
  assert.equal(res.totalAtRiskValue, null);
});

test("open vs overdue PO quantity, warehouse scope, and discount uplift", () => {
  const lots = [
    { id: "L1", product: "P1", batch: "B1", expiry: "2026-12-05T00:00:00Z", location: "LOC1", warehouse: "WH1", qty: 15, reserved: 0 },
    { id: "L2", product: "P1", batch: "B2", expiry: "2026-12-05T00:00:00Z", location: "LOC2", warehouse: "WH2", qty: 50, reserved: 0 },
  ];
  const pos = [
    { id: "PO1", warehouse: "WH1", status: "Sent", expectedDate: "2026-12-05T00:00:00Z", lines: [{ product: "P1", qty: 5, receivedQty: 0 }] },
    { id: "PO2", warehouse: "WH1", status: "Sent", expectedDate: "2026-11-25T00:00:00Z", lines: [{ product: "P1", qty: 20, receivedQty: 0 }] },
  ];

  const res = simulateInventoryExpiry(products, lots, orders, pos, {
    warehouseScope: "WH1",
    skuFilter: "P1",
    categoryFilter: "ALL",
    batchFilter: "ALL",
    historyWindowDays: 10,
    expiryWindowDays: 30,
    leadTimeDays: 2,
    safetyStock: 10,
    discountUpliftPct: 100,
    dailyDemandOverride: null,
  }, now);

  assert.equal(res.overduePoCount, 1);
  assert.equal(res.overduePoQty, 20);
  assert.equal(res.reorderSkusCount, 1); // 15 usable + 5 open PO = 20 <= ROP 20 (overdue PO2 excluded)
  assert.equal(res.totalAtRiskQty, 0);
});
