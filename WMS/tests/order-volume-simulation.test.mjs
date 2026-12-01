import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyOrderLoadBand,
  DEFAULT_ORDER_THRESHOLDS,
  simulateOrderVolume,
} from "../lib/order-volume-simulation.ts";

const now = Date.parse("2026-12-01T00:00:00Z");

const sampleProducts = [
  { id: "P1", name: "Widget A", category: "General", barcode: "111", minimum: 10, price: 100, promotion: "" },
  { id: "P2", name: "Widget B", category: "General", barcode: "222", minimum: 10, price: 200, promotion: "" },
];

const sampleOrders = [
  {
    id: "O1",
    warehouse: "WH1",
    status: "Dispatched",
    createdAt: "2026-11-25T00:00:00Z",
    lines: [
      { product: "P1", qty: 50, picked: 50, packed: 50 },
      { product: "P2", qty: 10, picked: 10, packed: 10 },
    ],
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
    createdAt: "2026-11-27T00:00:00Z",
    lines: [{ product: "P1", qty: 80, picked: 0, packed: 0 }],
  },
  {
    id: "O4",
    warehouse: "WH2",
    status: "Dispatched",
    createdAt: "2026-11-28T00:00:00Z",
    lines: [{ product: "P1", qty: 40, picked: 40, packed: 40 }],
  },
  {
    id: "O5",
    warehouse: "WH1",
    status: "Dispatched",
    createdAt: "2026-10-01T00:00:00Z", // outside 10-day window
    lines: [{ product: "P1", qty: 90, picked: 90, packed: 90 }],
  },
];

const sampleLots = [
  { id: "L1", product: "P1", batch: "B1", expiry: "2027-01-01", location: "LOC1", warehouse: "WH1", qty: 30, reserved: 10 },
  { id: "L2", product: "P1", batch: "B2", expiry: "2025-01-01", location: "LOC1", warehouse: "WH1", qty: 100, reserved: 0 }, // expired
  { id: "L3", product: "P2", batch: "B3", expiry: "2027-01-01", location: "LOC2", warehouse: "WH1", qty: 50, reserved: 0 },
];

test("no valid orders returns No data (not OK)", () => {
  const res = simulateOrderVolume([], sampleLots, sampleProducts, {
    warehouseScope: "WH1",
    growthPct: 0,
    historyWindowDays: 10,
    forecastPeriodDays: 10,
    pickers: 2,
    shiftHoursPerDay: 8,
    productivePct: 100,
    pickRatePerHour: 10,
    thresholds: DEFAULT_ORDER_THRESHOLDS,
  }, now);

  assert.equal(res.validOrdersCount, 0);
  assert.equal(res.loadPct, null);
  assert.equal(res.pickersNeeded, null);
  assert.equal(res.band, "No data");
});

test("missing pickers, shift hours, or pick rate returns No data", () => {
  const res = simulateOrderVolume(sampleOrders, sampleLots, sampleProducts, {
    warehouseScope: "WH1",
    growthPct: 0,
    historyWindowDays: 10,
    forecastPeriodDays: 10,
    pickers: null,
    shiftHoursPerDay: 8,
    productivePct: 100,
    pickRatePerHour: 10,
    thresholds: DEFAULT_ORDER_THRESHOLDS,
  }, now);

  assert.equal(res.loadPct, null);
  assert.equal(res.pickersNeeded, null);
  assert.equal(res.band, "No data");
});

test("pickers entered as 0 with demand > 0 returns No capacity", () => {
  const res = simulateOrderVolume(sampleOrders, sampleLots, sampleProducts, {
    warehouseScope: "WH1",
    growthPct: 0,
    historyWindowDays: 10,
    forecastPeriodDays: 10,
    pickers: 0,
    shiftHoursPerDay: 8,
    productivePct: 100,
    pickRatePerHour: 10,
    thresholds: DEFAULT_ORDER_THRESHOLDS,
  }, now);

  assert.equal(res.loadPct, null);
  assert.equal(res.band, "No capacity");
});

test("overload (>100%) calculates backlog and pickers needed", () => {
  const recentOrder = [{ ...sampleOrders[0], createdAt: "2026-12-01T00:00:00Z" }];
  const res = simulateOrderVolume(recentOrder, sampleLots, sampleProducts, {
    warehouseScope: "WH1",
    growthPct: 0,
    historyWindowDays: 1,
    forecastPeriodDays: 1,
    pickers: 1,
    shiftHoursPerDay: 1,
    productivePct: 100,
    pickRatePerHour: 1,
    thresholds: DEFAULT_ORDER_THRESHOLDS,
  }, now);

  assert.equal(res.loadPct, 200);
  assert.equal(res.backlogLinesPerDay, 1);
  assert.equal(res.pickersNeeded, 2);
  assert.equal(res.band, "Overload");
});

test("band edges: 85 and 100", () => {
  assert.equal(classifyOrderLoadBand(84.9, 84.9, 100, 1), "OK");
  assert.equal(classifyOrderLoadBand(85, 85, 100, 1), "Warning");
  assert.equal(classifyOrderLoadBand(100, 100, 100, 1), "Warning");
  assert.equal(classifyOrderLoadBand(100.1, 100.1, 100, 1), "Overload");
});

test("growth %, cancelled/draft exclusion, warehouse scope, history window dates, and SKU forecast period", () => {
  // Only O1 is valid in WH1 within 10 days. O2 (Cancelled), O3 (Draft), O4 (WH2), O5 (too old) excluded.
  // P1: 50 units / 10 days = 5/day. With +100% growth and 20-day forecast = 5 * 2 * 20 = 200 units.
  // Usable P1 stock: 30 - 10 = 20. Shortage = 180.
  const res = simulateOrderVolume(sampleOrders, sampleLots, sampleProducts, {
    warehouseScope: "WH1",
    growthPct: 100,
    historyWindowDays: 10,
    forecastPeriodDays: 20,
    pickers: 4,
    shiftHoursPerDay: 8,
    productivePct: 85,
    pickRatePerHour: 60,
    thresholds: DEFAULT_ORDER_THRESHOLDS,
  }, now);

  assert.equal(res.validOrdersCount, 1);
  assert.equal(res.simulatedOrdersPerDay, 0.2);
  assert.equal(res.topShortageSkus[0].productId, "P1");
  assert.equal(res.topShortageSkus[0].forecastDemandUnits, 200);
  assert.equal(res.topShortageSkus[0].shortageUnits, 180);
});
