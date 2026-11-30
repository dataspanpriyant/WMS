"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowDownUp, ArrowRight, Check, Clock3, Download, MapPin, PackageOpen, RotateCcw, Sparkles, Undo2, Redo2, X } from "lucide-react";
import { mapPlacementIssue, type Location, type Lot, type Order, type Product } from "@/lib/wms";
import { changedLocationIds, analyzePickHistory, applyScenarioMoves, routeDistance, type Point, type ScenarioMove, type ScenarioState } from "@/lib/layout-scenario";
import { SimulationWarehouseMap } from "./warehouse-space-map";
import styles from "./warehouse-layout-editor.module.css";

type Data = { products: Product[]; warehouses: { id: string; name: string }[]; locations: Location[]; lots: Lot[]; orders: Order[]; receipts: import("@/lib/wms").Receipt[]; suppliers: { id: string; name: string }[]; rackGrids?: NonNullable<Parameters<typeof SimulationWarehouseMap>[0]["state"]["rackGrids"]>; layoutBlocks?: NonNullable<Parameters<typeof SimulationWarehouseMap>[0]["state"]["layoutBlocks"]>; layoutSections?: NonNullable<Parameters<typeof SimulationWarehouseMap>[0]["state"]["layoutSections"]> };
type Snapshot = ScenarioState;
const fmt = new Intl.NumberFormat("en-IN");
const clone = (s: Snapshot): Snapshot => ({ moves: [...s.moves], pickingPoint: s.pickingPoint, dispatchPoint: s.dispatchPoint });

export default function WarehouseLayoutEditor({ state, warehouseScope }: { state: Data; warehouseScope: string }) {
  const warehouse = warehouseScope === "ALL" ? state.warehouses[0]?.id || "" : warehouseScope;
  const warehouseName = state.warehouses.find((w) => w.id === warehouse)?.name || "Warehouse";
  const locations = useMemo(() => state.locations.filter((location) => location.warehouse === warehouse), [state.locations, warehouse]);
  const baseLots = useMemo(() => state.lots.filter((lot) => lot.warehouse === warehouse || (!lot.warehouse && locations.some((location) => location.id === lot.location))), [state.lots, warehouse, locations]);
  const orders = state.orders.filter((order) => !order.warehouse || order.warehouse === warehouse);
  const [range, setRange] = useState(30);
  const [view, setView] = useState<"Current" | "Proposed">("Proposed");
  const [colorMode, setColorMode] = useState<"occupancy" | "movement">("occupancy");
  const [scenario, setScenario] = useState<Snapshot>({ moves: [], pickingPoint: "", dispatchPoint: "" });
  const [undoStack, setUndoStack] = useState<Snapshot[]>([]), [redoStack, setRedoStack] = useState<Snapshot[]>([]);
  const [selected, setSelected] = useState(""), [selectedLot, setSelectedLot] = useState(""), [moveFrom, setMoveFrom] = useState(""), [moveQty, setMoveQty] = useState(1);
  const [mode, setMode] = useState<"pick" | "dispatch" | "swap" | "">("");
  const [swapFrom, setSwapFrom] = useState("");
  const [notice, setNotice] = useState("");
  const [speed, setSpeed] = useState(""), [metresPerUnit, setMetresPerUnit] = useState("");
  const [positions, setPositions] = useState<Record<string, Point>>({});
  const sourceFingerprint = JSON.stringify([locations, baseLots, orders]);
  const initialFingerprint = useRef(sourceFingerprint);
  const liveChanged = scenario.moves.length > 0 && initialFingerprint.current !== sourceFingerprint;
  const scenarioRef = useRef(scenario); scenarioRef.current = scenario;
  const propose = (next: Snapshot) => { setUndoStack((stack) => [...stack, clone(scenarioRef.current)]); setRedoStack([]); setScenario(next); setNotice(""); };
  const dateTo = new Date(); const dateFrom = new Date(dateTo.valueOf() - range * 86400000);
  const pickHistory = useMemo(() => analyzePickHistory(orders, warehouse, dateFrom, dateTo), [orders, warehouse, range]);
  const proposedLots = useMemo(() => {
    try { return applyScenarioMoves({ locations, lots: baseLots, products: state.products, orders, receipts: state.receipts }, scenario.moves); }
    catch { return baseLots; }
  }, [locations, baseLots, state.products, orders, scenario.moves]);
  const displayedLots = view === "Current" ? baseLots : proposedLots;
  const changed = changedLocationIds(scenario.moves);
  const usedByBin = (lots: Lot[], id: string) => lots.filter((lot) => lot.location === id).reduce((n, lot) => n + lot.qty, 0);
  const occupancy = (lots: Lot[]) => locations.filter((location) => !location.blocked && location.zone !== "QUARANTINE" && usedByBin(lots, location.id) > 0).length;
  const emptyBins = (lots: Lot[]) => locations.filter((location) => !location.blocked && location.zone !== "QUARANTINE" && usedByBin(lots, location.id) === 0).length;
  const usableCapacity = locations.filter((location) => !location.blocked && location.zone !== "QUARANTINE").reduce((sum, location) => sum + Math.max(0, location.capacity), 0);
  const usableLocations = new Set(locations.filter((location) => !location.blocked && location.zone !== "QUARANTINE").map((location) => location.id));
  const occupiedUnits = (lots: Lot[]) => lots.filter((lot) => usableLocations.has(lot.location)).reduce((sum, lot) => sum + lot.qty, 0);
  const util = (lots: Lot[]) => usableCapacity ? occupiedUnits(lots) / usableCapacity * 100 : null;
  const picksByLocation = useMemo(() => {
    const result: Record<string, number> = {};
    for (const order of orders) {
      if (!order.pickedAt) continue;
      const date = new Date(order.pickedAt); if (date < dateFrom || date > dateTo) continue;
      const creditedByProduct: Record<string, number> = {};
      for (const allocation of order.allocations) {
        const picked = order.lines.filter((line) => line.product === allocation.product).reduce((sum, line) => sum + line.picked, 0);
        const credited = Math.min(allocation.qty, Math.max(0, picked - (creditedByProduct[allocation.product] || 0)));
        if (!credited) continue;
        const lot = baseLots.find((item) => item.id === allocation.lot);
        if (lot) { result[lot.location] = (result[lot.location] || 0) + credited; creditedByProduct[allocation.product] = (creditedByProduct[allocation.product] || 0) + credited; }
      }
    }
    return result;
  }, [orders, baseLots, range]);
  const movedPicks = useMemo(() => {
    const picks = { ...picksByLocation };
    for (const move of scenario.moves) {
      const sourceLot = baseLots.find((lot) => lot.id === move.lotId);
      if (!sourceLot) continue;
      const movedPickQty = (picksByLocation[move.from] || 0) * Math.min(1, move.quantity / Math.max(1, sourceLot.qty));
      picks[move.from] = Math.max(0, (picks[move.from] || 0) - movedPickQty);
      picks[move.to] = (picks[move.to] || 0) + movedPickQty;
    }
    return picks;
  }, [picksByLocation, scenario.moves, baseLots]);
  const distanceCurrent = routeDistance(locations, positions, scenario.pickingPoint, scenario.dispatchPoint, picksByLocation);
  const distanceProposed = routeDistance(locations, positions, scenario.pickingPoint, scenario.dispatchPoint, movedPicks);
  const timeEstimate = (distance: number | null) => {
    const speedN = Number(speed), scaleN = Number(metresPerUnit);
    return distance !== null && speedN > 0 && scaleN > 0 ? distance * scaleN / speedN : null;
  };
  const selectedLocation = locations.find((item) => item.id === selected);
  const binLots = displayedLots.filter((lot) => lot.location === selected && lot.qty > 0);
  const activeLot = displayedLots.find((lot) => lot.id === selectedLot) || binLots[0];
  const positionsStable = useCallback((next: Record<string, Point>) => setPositions((old) => JSON.stringify(old) === JSON.stringify(next) ? old : next), []);
  const selectedFastProducts = Object.entries(pickHistory.byProduct).sort((a, b) => b[1] - a[1]);
  const classifications = new Map<string, string>();
  if (selectedFastProducts.length >= 3) selectedFastProducts.forEach(([id], index) => classifications.set(id, index < Math.ceil(selectedFastProducts.length * .2) ? "Fast mover · low confidence" : index >= Math.floor(selectedFastProducts.length * .8) ? "Slow mover · low confidence" : "Medium · low confidence"));
  const productName = (id: string) => state.products.find((item) => item.id === id)?.name || id;

  function stageMove(from: string, to: string, lotId = selectedLot, quantity = moveQty) {
    if (view === "Current") { setNotice("Switch to Proposed to edit the simulation."); return; }
    const lot = proposedLots.find((item) => item.id === lotId && item.location === from);
    if (!lot) { setNotice("Select an available product lot in the source bin first."); return; }
    const move: ScenarioMove = { id: crypto.randomUUID(), lotId, productId: lot.product, from, to, quantity };
    try { applyScenarioMoves({ locations, lots: baseLots, products: state.products, orders, receipts: state.receipts }, [...scenario.moves, move]); propose({ ...clone(scenario), moves: [...scenario.moves, move] }); setMoveFrom(""); setSelected(to); setSelectedLot(""); setNotice(`${quantity} units staged in the proposed layout. Live stock was not changed.`); }
    catch (error) { setNotice(error instanceof Error ? error.message : "This proposed move is invalid."); }
  }
  function selectBin(location: Location) {
    if (mode === "pick" || mode === "dispatch") { propose({ ...clone(scenario), [mode === "pick" ? "pickingPoint" : "dispatchPoint"]: location.id }); setMode(""); setNotice(`${mode === "pick" ? "Picking" : "Dispatch"} point set to ${location.id}. Recommendations recalculated.`); return; }
    if (mode === "swap") {
      if (!swapFrom) { setSwapFrom(location.id); setSelected(location.id); return; }
      if (swapFrom === location.id) { setMode(""); setSwapFrom(""); return; }
      const first = proposedLots.filter((lot) => lot.location === swapFrom && lot.qty > 0), second = proposedLots.filter((lot) => lot.location === location.id && lot.qty > 0);
      if (first.length !== 1 || second.length !== 1) { setNotice("Swap requires exactly one product lot in each bin."); setMode(""); setSwapFrom(""); return; }
      const group = crypto.randomUUID();
      const firstMove: ScenarioMove = { id: crypto.randomUUID(), lotId: first[0].id, productId: first[0].product, from: swapFrom, to: location.id, quantity: first[0].qty - first[0].reserved, swapGroup: group };
      const secondMove: ScenarioMove = { id: crypto.randomUUID(), lotId: second[0].id, productId: second[0].product, from: location.id, to: swapFrom, quantity: second[0].qty - second[0].reserved, swapGroup: group };
      try { const moves = [...scenario.moves, firstMove, secondMove]; applyScenarioMoves({ locations, lots: baseLots, products: state.products, orders, receipts: state.receipts }, moves); propose({ ...clone(scenario), moves }); setNotice("Swap staged in proposed layout; live inventory was not changed."); }
      catch (error) { setNotice(error instanceof Error ? error.message : "Swap is not valid."); }
      setMode(""); setSwapFrom(""); return;
    }
    if (moveFrom && location.id !== moveFrom) { stageMove(moveFrom, location.id); return; }
    setSelected(location.id); setSelectedLot("");
  }
  function undo() { if (!undoStack.length) return; const previous = undoStack.at(-1)!; setRedoStack((stack) => [...stack, clone(scenario)]); setUndoStack((stack) => stack.slice(0, -1)); setScenario(previous); setNotice("Last simulation change undone."); }
  function redo() { if (!redoStack.length) return; const next = redoStack.at(-1)!; setUndoStack((stack) => [...stack, clone(scenario)]); setRedoStack((stack) => stack.slice(0, -1)); setScenario(next); setNotice("Simulation change restored."); }
  function reset() { setScenario({ moves: [], pickingPoint: "", dispatchPoint: "" }); setUndoStack([]); setRedoStack([]); setSelected(""); setSelectedLot(""); setMoveFrom(""); setNotice("Scenario reset. Live warehouse records were not changed."); }
  const recommendations = useMemo(() => {
    const output: { product: string; from: string; to: string; reason: string; impact: string; qty: number; lotId: string }[] = [];
    const placements = new Map<string, Lot[]>();
    for (const lot of proposedLots) if (lot.qty > 0) placements.set(lot.location, [...(placements.get(lot.location) || []), lot]);
    for (const [productId, picks] of selectedFastProducts.slice(0, 5)) {
      const lot = proposedLots.find((item) => item.product === productId && item.qty > item.reserved);
      const source = lot && locations.find((item) => item.id === lot.location);
      if (!lot || !source || !scenario.pickingPoint || !scenario.dispatchPoint || !positions[source.id]) continue;
      const srcCost = Math.abs(positions[source.id].x - positions[scenario.pickingPoint]?.x) + Math.abs(positions[source.id].y - positions[scenario.pickingPoint]?.y) + Math.abs(positions[source.id].x - positions[scenario.dispatchPoint]?.x) + Math.abs(positions[source.id].y - positions[scenario.dispatchPoint]?.y);
      const target = locations.filter((loc) => !loc.blocked && loc.zone !== "QUARANTINE" && loc.id !== source.id && !placements.has(loc.id) && loc.capacity >= lot.qty - lot.reserved && positions[loc.id]).filter((loc) => !mapPlacementIssue({ locations, lots: proposedLots, products: state.products, receipts: state.receipts }, lot, loc)).map((loc) => ({ loc, cost: Math.abs(positions[loc.id].x - positions[scenario.pickingPoint]?.x) + Math.abs(positions[loc.id].y - positions[scenario.pickingPoint]?.y) + Math.abs(positions[loc.id].x - positions[scenario.dispatchPoint]?.x) + Math.abs(positions[loc.id].y - positions[scenario.dispatchPoint]?.y) })).filter((item) => item.cost < srcCost).sort((a, b) => a.cost - b.cost)[0];
      if (target) output.push({ product: productName(productId), from: source.id, to: target.loc.id, reason: `${classifications.get(productId) || `Provisional pick ranking · ${fmt.format(picks)} allocated picked units`} · closer on estimated map grid. Pick history confidence is low.`, impact: `Potentially shorter estimate: ${srcCost - target.cost} layout units per allocated pick.`, qty: lot.qty - lot.reserved, lotId: lot.id });
    }
    for (const [from, binLots] of placements) {
      const loc = locations.find((item) => item.id === from), lot = binLots[0];
      if (!loc || !lot || binLots.length !== 1 || lot.reserved || lot.qty <= 0 || lot.qty / Math.max(1, loc.capacity) > .25) continue;
      const target = locations.find((item) => item.id !== from && !item.blocked && item.zone !== "QUARANTINE" && item.capacity - usedByBin(proposedLots, item.id) >= lot.qty && proposedLots.filter((candidate) => candidate.location === item.id).every((candidate) => candidate.product === lot.product && candidate.batch === lot.batch && candidate.expiry === lot.expiry) && !mapPlacementIssue({ locations, lots: proposedLots, products: state.products, receipts: state.receipts }, lot, item));
      if (target) output.push({ product: productName(lot.product), from, to: target.id, reason: `Underused bin: ${lot.qty}/${loc.capacity} units. Consolidation could free one bin.`, impact: "1 bin freed after staging; capacity utilization stays unchanged.", qty: lot.qty, lotId: lot.id });
    }
    return output.slice(0, 6);
  }, [proposedLots, locations, selectedFastProducts.map((item) => item.join(":")).join("|"), positions, scenario.pickingPoint, scenario.dispatchPoint, range]);
  const currentUtil = util(baseLots), proposedUtil = util(proposedLots);
  const validCapacity = locations.every((loc) => usedByBin(proposedLots, loc.id) <= loc.capacity || usedByBin(proposedLots, loc.id) <= usedByBin(baseLots, loc.id));
  const underusedBins = locations.filter((loc) => !loc.blocked && usedByBin(proposedLots, loc.id) > 0 && usedByBin(proposedLots, loc.id) / Math.max(1, loc.capacity) <= .25).length;
  const overfilledBins = locations.filter((loc) => usedByBin(proposedLots, loc.id) > loc.capacity).length;
  const historyText = `${range} days · ${fmt.format(pickHistory.records)} picked line records · allocation coverage ${pickHistory.records ? Math.round(pickHistory.covered / pickHistory.records * 100) : 0}% · ${pickHistory.confidence.toLowerCase()} confidence`;
  const impactDistance = distanceCurrent === null || distanceProposed === null ? "Unavailable" : `${fmt.format(Math.round(distanceCurrent))} → ${fmt.format(Math.round(distanceProposed))}`;
  function exportMoves() {
    const rows = [["Product ID", "Product", "From bin", "To bin", "Quantity", "Note"], ...scenario.moves.map((move) => [move.productId, productName(move.productId), move.from, move.to, String(move.quantity), "Simulation only; size and weight not verified"])];
    const csv = rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "warehouse-layout-proposed-moves.csv"; anchor.click(); URL.revokeObjectURL(url);
    setNotice("Proposed move list exported as CSV. Live records were not changed.");
  }
  return <div className={styles.editor}>
    <header className={styles.top}><div><span>WAREHOUSE LAYOUT &amp; PRODUCT PLACEMENT</span><h1>Warehouse layout</h1><p>Test product placement in a temporary copy of the live warehouse.</p></div><div className={styles.topControls}><label>Warehouse<strong>{warehouseName}</strong></label><label>Date range<select value={range} onChange={(event) => setRange(Number(event.target.value))}><option value={30}>30 days</option><option value={60}>60 days</option><option value={90}>90 days</option></select></label><button onClick={() => { if (recommendations.length) { const rec = recommendations[0]; stageMove(rec.from, rec.to, rec.lotId, rec.qty); } else setNotice("No safe recommendation is available from the recorded pick allocations and current map points."); }}><Sparkles size={15}/> Auto Recommend</button><button onClick={reset}><RotateCcw size={15}/> Reset</button><button onClick={exportMoves}><Download size={15}/> Export</button></div></header>
    <div className={styles.metrics}>{[["Occupied bins", `${occupancy(baseLots)} → ${occupancy(proposedLots)}`, "occupied"], ["Available bins", `${emptyBins(baseLots)} → ${emptyBins(proposedLots)}`, `${Math.max(0, emptyBins(proposedLots) - emptyBins(baseLots))} bins freed`], ["Space utilization", `${currentUtil === null ? "Unavailable" : `${currentUtil.toFixed(1)}%`} → ${proposedUtil === null ? "Unavailable" : `${proposedUtil.toFixed(1)}%`}`, "Relocation alone does not change usable capacity"], ["Picking distance", impactDistance, distanceCurrent === null ? "Set both points · layout estimate" : "Estimated layout units - ignores real walking routes"], ["Movement time", timeEstimate(distanceCurrent) === null ? "Unavailable" : `${timeEstimate(distanceCurrent)!.toFixed(1)} → ${(timeEstimate(distanceProposed) ?? 0).toFixed(1)} min`, "Estimate requires speed and metres per layout unit"]].map(([title, value, note]) => <article key={title}><small>{title}</small><strong>{value}</strong><span>{note}</span></article>)}</div>
    <div className={styles.controls}><div className={styles.segment}><button aria-pressed={view === "Current"} onClick={() => setView("Current")}>Current</button><button aria-pressed={view === "Proposed"} onClick={() => setView("Proposed")}>Proposed{changed.size > 0 && <i>{changed.size} changed</i>}</button></div><div className={styles.tools}><button onClick={() => { setMode("pick"); setNotice("Select a bin on the map as the Picking point."); }}><MapPin size={14}/> Set Picking point</button><button onClick={() => { setMode("dispatch"); setNotice("Select a bin on the map as the Dispatch point."); }}><MapPin size={14}/> Set Dispatch point</button><label>Map colors<select value={colorMode} onChange={(event) => setColorMode(event.target.value as typeof colorMode)}><option value="occupancy">Occupancy</option><option value="movement">Movement</option></select></label><button onClick={undo} disabled={!undoStack.length}><Undo2 size={14}/> Undo</button><button onClick={redo} disabled={!redoStack.length}><Redo2 size={14}/> Redo</button></div></div>
    <div className={styles.body}>
      <section className={styles.mapCard}><div className={styles.mapHeading}><div><b>{warehouseName}</b><span>{locations.length} recorded bins · {view} layout</span></div><div className={styles.legend}><i data-color="occupied"/>Occupied <i data-color="available"/>Available <i data-color="blocked"/>Blocked <i data-color="changed"/>Changed</div></div>
        <div className={styles.mapArea} data-color-mode={colorMode}><SimulationWarehouseMap state={state} warehouse={warehouse} lots={displayedLots} changed={view === "Proposed" ? changed : new Set()} selected={selected} pickingPoint={scenario.pickingPoint} dispatchPoint={scenario.dispatchPoint} colorMode={colorMode} moves={view === "Proposed" ? scenario.moves : []} pickCounts={view === "Proposed" ? movedPicks : picksByLocation} onSelect={selectBin} onPointChange={selectBin} onDropLocation={(from, to) => { const lot = proposedLots.find((item) => item.location === from && item.qty > item.reserved); if (lot) { setSelectedLot(lot.id); setMoveQty(lot.qty - lot.reserved); stageMove(from, to, lot.id, lot.qty - lot.reserved); } }} onMeasure={positionsStable}/></div>
        <div className={styles.mapFooter}><span>Picking: {scenario.pickingPoint || "not set"}</span><span>Dispatch: {scenario.dispatchPoint || "not set"}</span><span>{historyText}</span></div>
      </section>
      <aside className={styles.side}>
        <section className={styles.panel}><h2><PackageOpen size={16}/> Selected bin</h2>{selectedLocation ? <><strong className={styles.binId}>{selectedLocation.id}</strong><div className={styles.facts}><span>Product</span><b>{binLots.length ? binLots.map((lot) => productName(lot.product)).join(", ") : "Available"}</b><span>SKU / lot</span><b>{binLots.map((lot) => `${lot.product} · ${lot.batch}`).join("; ") || "—"}</b><span>Capacity</span><b>{fmt.format(selectedLocation.capacity)}</b><span>Current occupancy</span><b>{fmt.format(usedByBin(baseLots, selectedLocation.id))} units</b><span>Proposed occupancy</span><b>{fmt.format(usedByBin(proposedLots, selectedLocation.id))} units</b><span>Status</span><b>{selectedLocation.blocked ? "Blocked" : usedByBin(proposedLots, selectedLocation.id) >= selectedLocation.capacity ? "Full" : "Available"}</b></div>{binLots.length > 0 && <label className={styles.field}>Product lot<select value={selectedLot || binLots[0]?.id} onChange={(event) => setSelectedLot(event.target.value)}>{binLots.map((lot) => <option key={lot.id} value={lot.id}>{productName(lot.product)} · {lot.batch} · {lot.qty} units ({lot.reserved} reserved)</option>)}</select></label>}
          {activeLot && <><label className={styles.field}>Move quantity<input type="number" min="1" max={Math.max(0, activeLot.qty - activeLot.reserved)} value={moveQty} onChange={(event) => setMoveQty(Math.max(1, Number(event.target.value) || 1))}/><small>{activeLot.reserved} reserved; only unreserved stock can move.</small></label><button className={styles.primary} disabled={view !== "Proposed" || selectedLocation.blocked || activeLot.qty <= activeLot.reserved} onClick={() => { setSelectedLot(activeLot.id); setMoveFrom(selectedLocation.id); setMoveQty(Math.max(1, activeLot.qty - activeLot.reserved)); setNotice("Choose a destination bin on the map, or drag this product to one."); }}>{moveFrom === selectedLocation.id ? "Choose destination on map" : "Move product"}</button><button className={styles.secondary} disabled={activeLot.qty <= activeLot.reserved} onClick={() => { setSelectedLot(activeLot.id); setMode("swap"); setSwapFrom(selectedLocation.id); setNotice("Select another compatible bin to swap unreserved stock. Reserved units stay in place."); }}><ArrowDownUp size={14}/> Swap product</button></>}
          {!binLots.length && <p className={styles.helper}>Select a product bin, then drag it to a destination or click Move product and choose a target.</p>}
          </> : <p className={styles.helper}>Select a bin on the layout to inspect its product, capacity and occupancy.</p>}</section>
        <section className={styles.panel}><h2><Sparkles size={16}/> Recommendations</h2><p className={styles.sub}>{historyText}</p><p className={styles.spaceReview}>{underusedBins} underused bins · {overfilledBins} overfilled bins. Consolidation previews show bins freed; relocation alone does not claim utilization gain.</p>{recommendations.length ? recommendations.map((recommendation, index) => <article className={styles.recommendation} key={`${recommendation.from}-${recommendation.to}-${index}`}><strong>{recommendation.product}</strong><small>{recommendation.from} <ArrowRight size={12}/> {recommendation.to} · {recommendation.qty} units</small><p>{recommendation.reason}</p><span>{recommendation.impact}</span><b>Size and weight not verified</b><button onClick={() => stageMove(recommendation.from, recommendation.to, recommendation.lotId, recommendation.qty)}>Preview and Apply to Proposed</button></article>) : <p className={styles.helper}>Recommendations need recorded picked-line allocations, valid map positions and both operational points. Underused bins are suggested for consolidation when a compatible destination exists.</p>}</section>
        <section className={styles.panel}><h2><Clock3 size={16}/> Estimate assumptions</h2><div className={styles.assumptions}><label>Walking speed (m/min)<input type="number" min="0" step="0.1" placeholder="Not provided" value={speed} onChange={(event) => setSpeed(event.target.value)}/></label><label>Metres per layout unit<input type="number" min="0" step="0.1" placeholder="Not provided" value={metresPerUnit} onChange={(event) => setMetresPerUnit(event.target.value)}/></label></div><small>Time is an estimate and appears only when both assumptions and both map points are provided.</small></section>
        <section className={styles.panel}><h2><ArrowDownUp size={16}/> Proposed moves <span>{scenario.moves.length}</span></h2>{scenario.moves.length ? scenario.moves.map((move) => <div className={styles.moveRow} key={move.id}><span>{productName(move.productId)} · {move.quantity}</span><small>{move.from} <ArrowRight size={12}/> {move.to}</small><button aria-label="Remove staged move" onClick={() => propose({ ...clone(scenario), moves: scenario.moves.filter((item) => item.id !== move.id) })}><X size={13}/></button></div>) : <p className={styles.helper}>No product moves staged.</p>}</section>
      </aside>
    </div>
    {liveChanged && <p className={styles.liveWarning} role="alert"><AlertTriangle size={14}/> Live warehouse data changed while this scenario was being edited. Your proposed moves are retained; reset and refresh to reconcile.</p>}
    {notice && <p className={styles.notice} role="status">{notice}<button onClick={() => setNotice("")} aria-label="Dismiss">×</button></p>}
    <footer className={styles.footer}><span>{validCapacity ? "Simulation only · no live inventory or location records are written." : "Invalid placement detected. Fix over-capacity bins before continuing."}</span><div><button onClick={reset}>Reset</button><button className={styles.primary} onClick={() => setNotice(validCapacity ? `Scenario validated: ${scenario.moves.length} proposed moves. No live records were changed.` : "A proposed bin is over capacity; correct the move first.")}><Check size={14}/> Validate scenario</button></div></footer>
  </div>;
}
