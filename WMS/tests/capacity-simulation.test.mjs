import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyCapacityBand,
  DEFAULT_CAPACITY_THRESHOLDS,
  prefillInboundFromPOs,
  simulateCapacity,
} from "../lib/capacity-simulation.ts";

const sampleLocations = [
  { id: "WH1/A/R1/B1", warehouse: "WH1", zone: "A", rack: "R1", capacity: 100, kind: "Storage" },
  { id: "WH1/A/R1/B2", warehouse: "WH1", zone: "A", rack: "R1", capacity: 100, kind: "Storage" },
  { id: "WH1/B/R2/B1", warehouse: "WH1", zone: "B", rack: "R2", capacity: 100, kind: "Storage", blocked: true },
];

const sampleLots = [
  { id: "L1", product: "P1", batch: "B1", expiry: "2027-01-01", location: "WH1/A/R1/B1", warehouse: "WH1", qty: 80, reserved: 0 },
  { id: "L2", product: "P2", batch: "B2", expiry: "2027-01-01", location: "WH1/B/R2/B1", warehouse: "WH1", qty: 25, reserved: 0 },
];

test("zero inbound and outbound maintains current utilisation and shows Not filling", () => {
  const res = simulateCapacity(sampleLocations, sampleLots, {
    warehouseScope: "WH1",
    zoneFilter: "ALL",
    rackFilter: "ALL",
    periodDays: 30,
    inboundQty: 0,
    outboundQty: 0,
    addedRacks: 0,
    capacityPerAddedRack: 200,
    thresholds: DEFAULT_CAPACITY_THRESHOLDS,
  });

  assert.equal(res.usableCapacity, 200);
  assert.equal(res.usedUnits, 80);
  assert.equal(res.blockedUnits, 25);
  assert.equal(res.currentPct, 40);
  assert.equal(res.projectedPct, 40);
  assert.equal(res.dailyNetInflow, 0);
  assert.equal(res.daysToFull, null);
  assert.equal(res.daysToFullStatus, "Not filling");
  assert.equal(res.band, "Healthy");
});

test("empty locations returns null percentages (No data) without dividing by zero", () => {
  const res = simulateCapacity([], [], {
    warehouseScope: "WH1",
    zoneFilter: "ALL",
    rackFilter: "ALL",
    periodDays: 30,
    inboundQty: 50,
    outboundQty: 0,
    addedRacks: 0,
    capacityPerAddedRack: 200,
    thresholds: DEFAULT_CAPACITY_THRESHOLDS,
  });

  assert.equal(res.usableCapacity, 0);
  assert.equal(res.currentPct, null);
  assert.equal(res.projectedPct, null);
  assert.equal(res.daysToFull, null);
  assert.equal(res.daysToFullStatus, "No data");
  assert.equal(res.band, "No data");
});

test("Days to Full example: capacity 100, used 60, net 20 in 10 days = 20 days", () => {
  const locs = [{ id: "WH1/A/R1/B1", warehouse: "WH1", zone: "A", rack: "R1", capacity: 100, kind: "Storage" }];
  const lots = [{ id: "L1", product: "P1", batch: "B1", expiry: "2027-01-01", location: "WH1/A/R1/B1", warehouse: "WH1", qty: 60, reserved: 0 }];
  const res = simulateCapacity(locs, lots, {
    warehouseScope: "WH1",
    zoneFilter: "ALL",
    rackFilter: "ALL",
    periodDays: 10,
    inboundQty: 20,
    outboundQty: 0,
    addedRacks: 0,
    capacityPerAddedRack: 200,
    thresholds: DEFAULT_CAPACITY_THRESHOLDS,
  });

  assert.equal(res.daysToFullStatus, "Days");
  assert.equal(res.daysToFull, 20);
});

test("Days to Full shows Full when already at or over capacity", () => {
  const locs = [{ id: "WH1/A/R1/B1", warehouse: "WH1", zone: "A", rack: "R1", capacity: 100, kind: "Storage" }];
  const lots = [{ id: "L1", product: "P1", batch: "B1", expiry: "2027-01-01", location: "WH1/A/R1/B1", warehouse: "WH1", qty: 100, reserved: 0 }];
  const res = simulateCapacity(locs, lots, {
    warehouseScope: "WH1",
    zoneFilter: "ALL",
    rackFilter: "ALL",
    periodDays: 10,
    inboundQty: 20,
    outboundQty: 0,
    addedRacks: 0,
    capacityPerAddedRack: 200,
    thresholds: DEFAULT_CAPACITY_THRESHOLDS,
  });

  assert.equal(res.daysToFullStatus, "Full");
  assert.equal(res.daysToFull, null);
});

test("outbound > used + inbound sets validation error", () => {
  const res = simulateCapacity(sampleLocations, sampleLots, {
    warehouseScope: "WH1",
    zoneFilter: "ALL",
    rackFilter: "ALL",
    periodDays: 30,
    inboundQty: 10,
    outboundQty: 100,
    addedRacks: 0,
    capacityPerAddedRack: 200,
    thresholds: DEFAULT_CAPACITY_THRESHOLDS,
  });

  assert.ok(res.outboundError);
  assert.equal(res.projectedUsedUnits, 0);
});

test("band edges: 40, 75, 90, 100", () => {
  assert.equal(classifyCapacityBand(39.9), "Consolidate");
  assert.equal(classifyCapacityBand(40), "Healthy");
  assert.equal(classifyCapacityBand(74.9), "Healthy");
  assert.equal(classifyCapacityBand(75), "Warning");
  assert.equal(classifyCapacityBand(90), "Warning");
  assert.equal(classifyCapacityBand(90.1), "Critical");
  assert.equal(classifyCapacityBand(100), "Critical");
  assert.equal(classifyCapacityBand(100.1), "Block");
});

test("prefillInboundFromPOs filters by expectedDate, excludes Draft/Closed/Cancelled, and separates overdue", () => {
  const now = Date.parse("2026-12-01T00:00:00Z");
  const pos = [
    { id: "PO1", warehouse: "WH1", status: "Sent", expectedDate: "2026-12-05T00:00:00Z", lines: [{ product: "P1", qty: 50, receivedQty: 10 }] },
    { id: "PO2", warehouse: "WH1", status: "Partially received", expectedDate: "2026-11-25T00:00:00Z", lines: [{ product: "P1", qty: 30, receivedQty: 5 }] },
    { id: "PO3", warehouse: "WH1", status: "Sent", expectedDate: "2027-02-01T00:00:00Z", lines: [{ product: "P1", qty: 40, receivedQty: 0 }] },
    { id: "PO4", warehouse: "WH1", status: "Draft", expectedDate: "2026-12-05T00:00:00Z", lines: [{ product: "P1", qty: 20, receivedQty: 0 }] },
    { id: "PO5", warehouse: "WH1", status: "Closed", expectedDate: "2026-12-05T00:00:00Z", lines: [{ product: "P1", qty: 100, receivedQty: 100 }] },
    { id: "PO6", warehouse: "WH1", status: "Sent", expectedDate: "2026-12-05T00:00:00Z", lines: [{ product: "P1", qty: 10, receivedQty: 15 }] },
  ];
  const res = prefillInboundFromPOs(pos, "WH1", 10, now);
  assert.equal(res.inboundQty, 40);
  assert.equal(res.overdueQty, 25);
  assert.equal(res.overdueCount, 1);
});
