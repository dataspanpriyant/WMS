"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Calculator, CheckCircle2, Package, Play, RotateCcw, ShieldAlert, Warehouse } from "lucide-react";
import type { State } from "@/lib/wms";
import WarehouseLayoutEditor from "./warehouse-layout-editor";

type SimulationState = Pick<State, "products" | "warehouses" | "locations" | "lots" | "orders" | "receipts" | "suppliers" | "rackGrids" | "layoutBlocks" | "layoutSections">;
type ModuleId = "layout" | "capacity" | "orders" | "inventory" | "shipping";
type Result = { current: { label: string; value: string }[]; proposed: { label: string; value: string }[]; warnings: string[]; recommendations: string[] };

const modules: { id: ModuleId; title: string }[] = [
  { id: "layout", title: "A. Warehouse Layout & Product Placement" },
  { id: "capacity", title: "B. Warehouse Capacity Planning" },
  { id: "orders", title: "C. Order Volume Simulation" },
  { id: "inventory", title: "D. Inventory & Expiry Management" },
  { id: "shipping", title: "E. Shipping & Vehicle Capacity Simulation" },
];

const defaultInputs = { incoming: "500", growth: "15", horizon: "30", scenarioOrders: "1000", lines: "2", units: "4", pickers: "4", pickerRate: "60", packers: "2", packRate: "45", expiryWindow: "30", rotationReduction: "30", shipOrders: "100", vehicleCapacity: "40", vehicles: "3" };

const n = (value: number) => Math.round(value).toLocaleString("en-IN");
const pct = (value: number) => `${Math.round(value)}%`;
const dateValue = (date: string) => { const time = Date.parse(date); return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time; };

export default function DecisionSimulator({ state, warehouseScope }: {
  state: SimulationState;
  warehouseScope: string;
}) {
  const [active, setActive] = useState<ModuleId>("layout");
  const [ran, setRan] = useState(false);
  const [inputs, setInputs] = useState(defaultInputs);
  const scopeLabel = warehouseScope === "ALL" ? "All warehouses" : state.warehouses.find((item) => item.id === warehouseScope)?.name || "Selected warehouse";
  const scoped = useMemo(() => {
    const inScope = (warehouse?: string) => warehouseScope === "ALL" || warehouse === warehouseScope;
    const locations = state.locations.filter((item) => inScope(item.warehouse));
    const lots = state.lots.filter((item) => inScope(item.warehouse || locations.find((location) => location.id === item.location)?.warehouse));
    const orders = state.orders.filter((item) => inScope(item.warehouse));
    const receipts = state.receipts.filter((item) => inScope(item.warehouse));
    const capacity = locations.reduce((sum, item) => sum + Math.max(0, item.capacity || 0), 0);
    const occupied = lots.reduce((sum, item) => sum + Math.max(0, item.qty || 0), 0);
    return { locations, lots, orders, receipts, capacity, occupied };
  }, [state, warehouseScope]);

  function update(key: keyof typeof inputs, value: string) { setInputs((current) => ({ ...current, [key]: value })); setRan(false); }
  function field(key: keyof typeof inputs, label: string, hint?: string) {
    return <label className="simulator-field"><span>{label}</span><input type="number" min="0" value={inputs[key]} onChange={(event) => update(key, event.target.value)} />{hint && <small>{hint}</small>}</label>;
  }
  const result = useMemo<Result>(() => {
    const input = (key: keyof typeof inputs) => Math.max(0, Number(inputs[key]) || 0);
    const warnings: string[] = [];
    const recommendations: string[] = [];
    let current: Result["current"] = [];
    let proposed: Result["proposed"] = [];
    if (active === "capacity") {
      const utilization = scoped.capacity ? (scoped.occupied / scoped.capacity) * 100 : 0;
      const projected = scoped.occupied + input("incoming") * (1 + input("growth") / 100);
      const projectedUtilization = scoped.capacity ? projected / scoped.capacity * 100 : 0;
      current = [{ label: "Storage capacity", value: scoped.capacity ? n(scoped.capacity) : "Unavailable" }, { label: "Occupied units", value: scoped.capacity ? n(scoped.occupied) : "Unavailable" }, { label: "Utilization", value: scoped.capacity ? pct(utilization) : "Unavailable" }, { label: "Available units", value: scoped.capacity ? n(Math.max(0, scoped.capacity - scoped.occupied)) : "Unavailable" }];
      proposed = [{ label: "Scenario demand", value: n(projected) }, { label: "Projected utilization", value: scoped.capacity ? pct(projectedUtilization) : "Unavailable" }, { label: "Projected free units", value: scoped.capacity ? n(Math.max(0, scoped.capacity - projected)) : "Unavailable" }, { label: "Shortage", value: scoped.capacity ? n(Math.max(0, projected - scoped.capacity)) : "Unavailable" }];
      if (!scoped.capacity) warnings.push("Location capacities are missing; capacity outputs cannot be calculated from live data.");
      else if (projected > scoped.capacity) warnings.push("The scenario exceeds recorded storage capacity.");
      recommendations.push(scoped.capacity && projected > scoped.capacity ? "Redistribute or delay inbound stock before the scenario horizon." : "Review the proposed inbound volume against receiving and putaway schedules.");
    } else if (active === "orders") {
      const openOrders = scoped.orders.filter((order) => !["Dispatched", "Cancelled"].includes(order.status)).length;
      const scenarioUnits = input("scenarioOrders") * input("units");
      const pickHours = input("pickerRate") ? scenarioUnits / input("pickerRate") : 0;
      const packHours = input("packRate") ? input("scenarioOrders") * input("lines") / input("packRate") : 0;
      const availablePickHours = input("pickers");
      const availablePackHours = input("packers");
      current = [{ label: "Open orders", value: n(openOrders) }, { label: "Recorded order lines", value: n(scoped.orders.reduce((sum, order) => sum + order.lines.length, 0)) }, { label: "Historical throughput", value: "Unavailable" }, { label: "Current SLA risk", value: "Unavailable" }];
      proposed = [{ label: "Scenario units", value: n(scenarioUnits) }, { label: "Picking workload", value: `${pickHours.toFixed(1)} hrs` }, { label: "Packing workload", value: `${packHours.toFixed(1)} hrs` }, { label: "Capacity check", value: pickHours <= availablePickHours && packHours <= availablePackHours ? "Within input capacity" : "Bottleneck likely" }];
      if (pickHours > availablePickHours) warnings.push("Picking workload exceeds the entered picker-hours capacity.");
      if (packHours > availablePackHours) warnings.push("Packing workload exceeds the entered packer-hours capacity.");
      recommendations.push("Use the scenario as a staffing estimate; shift calendars, breaks and SLA targets are not present in the live model.");
    } else if (active === "inventory") {
      const now = Date.now();
      const windowMs = input("expiryWindow") * 86400000;
      const expired = scoped.lots.filter((lot) => dateValue(lot.expiry) < now);
      const atRisk = scoped.lots.filter((lot) => dateValue(lot.expiry) >= now && dateValue(lot.expiry) <= now + windowMs);
      const riskUnits = atRisk.reduce((sum, lot) => sum + lot.qty, 0);
      const proposedRisk = riskUnits * (1 - input("rotationReduction") / 100);
      current = [{ label: "Lots in scope", value: n(scoped.lots.length) }, { label: "Expired units", value: n(expired.reduce((sum, lot) => sum + lot.qty, 0)) }, { label: `Expiring within ${input("expiryWindow")} days`, value: n(riskUnits) }, { label: "Expiry write-off value", value: "Unavailable" }];
      proposed = [{ label: "At-risk units after FEFO action", value: n(Math.max(0, proposedRisk)) }, { label: "Units brought forward", value: n(riskUnits - proposedRisk) }, { label: "Rotation assumption", value: pct(input("rotationReduction")) }, { label: "Recovered value", value: "Unavailable" }];
      if (expired.length) warnings.push(`${n(expired.reduce((sum, lot) => sum + lot.qty, 0))} units are already past expiry in the selected scope.`);
      if (riskUnits) warnings.push(`${n(riskUnits)} units fall inside the selected expiry window.`);
      recommendations.push("Prioritize FEFO picking and confirm quarantine/disposal rules before moving stock.");
    } else {
      const ready = scoped.orders.filter((order) => order.status === "Packed").length;
      const orders = input("shipOrders");
      const capacity = input("vehicleCapacity");
      const availableVehicles = input("vehicles");
      const needed = capacity ? Math.ceil(orders / capacity) : 0;
      current = [{ label: "Packed orders", value: n(ready) }, { label: "Vehicle assignments", value: "Unavailable" }, { label: "Vehicle capacity", value: "Unavailable" }, { label: "Current load factor", value: "Unavailable" }];
      proposed = [{ label: "Orders to ship", value: n(orders) }, { label: "Vehicles needed", value: capacity ? n(needed) : "Unavailable" }, { label: "Vehicles entered", value: n(availableVehicles) }, { label: "Capacity gap", value: capacity ? n(Math.max(0, needed - availableVehicles)) : "Unavailable" }];
      if (!capacity) warnings.push("Vehicle capacity is not available in the live model; enter a scenario capacity to estimate fleet needs.");
      else if (needed > availableVehicles) warnings.push("The scenario needs more vehicles than the entered availability.");
      recommendations.push("Confirm carrier, route, weight and cube constraints before dispatch planning; these fields are not available in the current model.");
    }
    return { current, proposed, warnings, recommendations };
  }, [active, inputs, scoped]);

  const activeModule = modules.find((item) => item.id === active)!;
  return <section className="decision-simulator" aria-label="Decision Simulator">
    <header className="simulator-topbar"><div><span className="simulator-kicker"><Calculator size={14} /> DECISION SUPPORT</span><h2>Decision Simulator</h2><p>Model operational decisions before changing the warehouse.</p></div><div className="simulator-topbar-controls"><label className="simulator-module-select"><span>Simulation module</span><select value={active} onChange={(event) => { setActive(event.target.value as ModuleId); setRan(false); }} aria-label="Simulation module">{modules.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label><div className="simulator-scope"><Warehouse size={15} /><span>Scope</span><strong>{scopeLabel}</strong></div>{active !== "layout" && <div className="simulator-global-actions"><button type="button" className="primary-button" onClick={() => setRan(true)}><Play size={14} />Run Simulation</button><button type="button" className="secondary-button" onClick={() => { setInputs(defaultInputs); setRan(false); }}><RotateCcw size={14} />Reset</button></div>}</div></header>
      <div className="simulator-workspace">{active === "layout" ? <WarehouseLayoutEditor state={state} warehouseScope={warehouseScope} /> : <><div className="simulator-card simulator-input-card"><div className="simulator-card-heading"><div><span className="simulator-overline">{activeModule.title}</span><h3>Scenario configuration</h3><p>Adjust the assumptions below, then run the simulation.</p></div></div><div className="simulator-fields">{active === "capacity" && <>{field("incoming", "Incoming units")}{field("growth", "Growth over horizon (%)")}{field("horizon", "Planning horizon (days)")}</>}{active === "orders" && <>{field("scenarioOrders", "Scenario orders")}{field("lines", "Average lines per order")}{field("units", "Average units per order")}{field("pickers", "Picker-hours available")}{field("pickerRate", "Pick rate (units/hour)")}{field("packers", "Packer-hours available")}{field("packRate", "Pack rate (lines/hour)")}</>}{active === "inventory" && <>{field("expiryWindow", "Expiry risk window (days)")}{field("rotationReduction", "Expected risk reduction (%)", "Planning assumption; validate with FEFO performance")}</>}{active === "shipping" && <>{field("shipOrders", "Orders to ship")}{field("vehicleCapacity", "Orders per vehicle", "Scenario assumption")}{field("vehicles", "Vehicles available", "Scenario assumption")}</>}</div><div className="simulator-assumption-note"><ShieldAlert size={15} /><span><strong>Data boundary:</strong> {active === "shipping" ? "vehicle capacity, routes and load dimensions are unavailable in the current model." : active === "orders" ? "historical throughput, shift calendars and SLA targets are unavailable in the current model." : "outputs use the selected live records plus the assumptions shown above."}</span></div></div>
        {ran && <div className="simulator-card simulator-results"><div className="simulator-card-heading"><div><span className="simulator-overline">SIMULATION COMPLETE</span><h3>Current vs proposed</h3><p>Calculated from the selected scope: {scopeLabel}.</p></div><span className="simulator-readonly"><CheckCircle2 size={15} /> No live data changed</span></div><div className="simulator-result-columns"><div><h4>Current state</h4>{result.current.map((item) => <div className="simulator-result-row" key={item.label}><span>{item.label}</span><strong>{item.value}</strong></div>)}</div><div className="proposed"><h4>Proposed scenario</h4>{result.proposed.map((item) => <div className="simulator-result-row" key={item.label}><span>{item.label}</span><strong>{item.value}</strong></div>)}</div></div><div className="simulator-guidance"><div><h4><AlertTriangle size={15} /> Warnings</h4>{result.warnings.length ? result.warnings.map((item) => <p key={item}>{item}</p>) : <p className="good-guidance">No threshold warnings for the entered scenario.</p>}</div><div><h4><Package size={15} /> Recommendations</h4>{result.recommendations.map((item) => <p key={item}>{item}</p>)}</div></div></div>}
      </>}
      </div>
  </section>;
}
