"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  MapPin,
  Maximize2,
  Sparkles,
  Warehouse,
  X,
} from "lucide-react";
import { mapPlacementIssue, type Location, type Lot, type Order, type Product, type State } from "@/lib/wms";
import {
  applyScenarioMoves,
  changedLocationIds,
  routeDistance,
  type Point,
  type ScenarioMove,
  type ScenarioState,
} from "@/lib/layout-scenario";
import { estimatedPickMinutes, evaluatePlacementVerdict, buildPlacementTableRows } from "@/lib/layout-placement-decision";
import { useSimulationRunner } from "@/lib/use-simulation-runner";
import { SimulationWarehouseMap } from "./warehouse-space-map";
import type { ModuleOption } from "./simulator-header";
import styles from "./decision-simulator-enterprise.module.css";
import headerStyles from "./simulator-header-enterprise.module.css";
import { SimulatorHeader } from "./simulator-header";

const clone = (s: ScenarioState): ScenarioState => ({
  moves: [...s.moves],
  pickingPoint: s.pickingPoint,
  dispatchPoint: s.dispatchPoint,
});

type RunFingerprint = { value: string };
type LayoutRunResult = {
  currentDistance: number | null;
  proposedDistance: number | null;
  savedPct: number | null;
  currentPickMinutes: number | null;
  proposedPickMinutes: number | null;
  capacityIssues: number;
  overallVerdict: ReturnType<typeof evaluatePlacementVerdict>;
  moveRows: ReturnType<typeof buildPlacementTableRows>;
  recommendation: string;
};

function formatBinLabel(binId: string): string {
  if (!binId) return "—";
  const clean = decodeURIComponent(binId).trim();
  const parts = clean.split("/").filter(Boolean);
  if (parts.length >= 4) {
    return `Z-${parts[1]} / ${parts[2]} / ${parts[parts.length - 1]}`;
  }
  return clean;
}

export default function LayoutPlacementSimulator({
  state,
  warehouseScope,
  activeModule = "layout",
  onModuleChange,
  modules = [],
}: {
  state: Pick<
    State,
    | "products"
    | "warehouses"
    | "locations"
    | "lots"
    | "orders"
    | "receipts"
    | "suppliers"
    | "rackGrids"
    | "layoutBlocks"
    | "layoutSections"
  >;
  warehouseScope: string;
  activeModule?: string;
  onModuleChange?: (mod: string) => void;
  modules?: ModuleOption[];
}) {
  const defaultWarehouse = warehouseScope !== "ALL" ? warehouseScope : state.warehouses[0]?.id || "ALL";
  const [selectedWarehouse, setSelectedWarehouse] = useState<string>(
    defaultWarehouse
  );
  const [rangeDays, setRangeDays] = useState<number>(30);
  const [zoneFilter, setZoneFilter] = useState<string>("ALL");
  const [mapMode, setMapMode] = useState<"" | "pick" | "dispatch">("");
  const [actionType, setActionType] = useState<"move" | "swap">("move");

  const [selectedProduct, setSelectedProduct] = useState<string>("ALL");
  const [currentBin, setCurrentBin] = useState<string>("");
  const [targetBin, setTargetBin] = useState<string>("");
  const [moveQty, setMoveQty] = useState<number | null>(1);
  const [metresPerUnit, setMetresPerUnit] = useState("");
  const [walkingSpeed, setWalkingSpeed] = useState("");
  const [errorMsg, setErrorMsg] = useState<string>("");

  const [scenario, setScenario] = useState<ScenarioState>({
    moves: [],
    pickingPoint: "",
    dispatchPoint: "",
  });
  const [undoStack, setUndoStack] = useState<ScenarioState[]>([]);
  const [redoStack, setRedoStack] = useState<ScenarioState[]>([]);
  const [positions, setPositions] = useState<Record<string, Point>>({});
  const scenarioRef = useRef(scenario);
  scenarioRef.current = scenario;

  const positionsStable = useCallback((next: Record<string, Point>) => {
    setPositions((prev) => {
      const prevKeys = Object.keys(prev);
      const nextKeys = Object.keys(next);
      if (
        prevKeys.length === nextKeys.length &&
        nextKeys.every((k) => prev[k]?.x === next[k]?.x && prev[k]?.y === next[k]?.y)
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const locations = useMemo(
    () =>
      state.locations.filter(
        (l) => selectedWarehouse === "ALL" || l.warehouse === selectedWarehouse
      ),
    [state.locations, selectedWarehouse]
  );

  const baseLots = useMemo(
    () =>
      state.lots.filter(
        (lot) =>
          (selectedWarehouse === "ALL" ||
            lot.warehouse === selectedWarehouse ||
            locations.some((l) => l.id === lot.location)) &&
          lot.qty > 0
      ),
    [state.lots, selectedWarehouse, locations]
  );

  const orders = useMemo(
    () =>
      state.orders.filter(
        (o) => selectedWarehouse === "ALL" || !o.warehouse || o.warehouse === selectedWarehouse
      ),
    [state.orders, selectedWarehouse]
  );

  const availableZones = useMemo(() => {
    const z = new Set<string>();
    for (const l of locations) if (l.zone) z.add(l.zone);
    return ["ALL", ...Array.from(z).sort()];
  }, [locations]);

  const proposedLots = useMemo(() => {
    try {
      return applyScenarioMoves(
        { locations, lots: baseLots, products: state.products, orders, receipts: state.receipts },
        scenario.moves
      );
    } catch {
      return baseLots;
    }
  }, [locations, baseLots, state.products, orders, state.receipts, scenario.moves]);

  const changed = changedLocationIds(scenario.moves);

  const dateTo = useMemo(() => new Date(), []);
  const dateFrom = useMemo(() => new Date(dateTo.valueOf() - rangeDays * 86400000), [dateTo, rangeDays]);

  const picksByLocation = useMemo(() => {
    const result: Record<string, number> = {};
    for (const order of orders) {
      if (!order.pickedAt) continue;
      const d = new Date(order.pickedAt);
      if (d < dateFrom || d > dateTo) continue;
      const creditedByProduct: Record<string, number> = {};
      for (const alloc of order.allocations) {
        const picked = order.lines
          .filter((l) => l.product === alloc.product)
          .reduce((s, l) => s + l.picked, 0);
        const credited = Math.min(alloc.qty, Math.max(0, picked - (creditedByProduct[alloc.product] || 0)));
        if (!credited) continue;
        const lot = baseLots.find((item) => item.id === alloc.lot);
        if (lot) {
          result[lot.location] = (result[lot.location] || 0) + credited;
          creditedByProduct[alloc.product] = (creditedByProduct[alloc.product] || 0) + credited;
        }
      }
    }
    return result;
  }, [orders, baseLots, dateFrom, dateTo]);

  const picksAfterMoves = useCallback((moves: ScenarioMove[]) => {
    const picks = { ...picksByLocation };
    for (const move of moves) {
      const srcLot = baseLots.find((l) => l.id === move.lotId);
      if (!srcLot) continue;
      const movedQty = (picksByLocation[move.from] || 0) * Math.min(1, move.quantity / Math.max(1, srcLot.qty));
      picks[move.from] = Math.max(0, (picks[move.from] || 0) - movedQty);
      picks[move.to] = (picks[move.to] || 0) + movedQty;
    }
    return picks;
  }, [picksByLocation, baseLots]);
  const movedPicks = useMemo(() => picksAfterMoves(scenario.moves), [picksAfterMoves, scenario.moves]);

  const distCurrent = routeDistance(locations, positions, scenario.pickingPoint, scenario.dispatchPoint, picksByLocation);
  const distProposed = routeDistance(locations, positions, scenario.pickingPoint, scenario.dispatchPoint, movedPicks);
  const distanceSavedPct =
    distCurrent !== null && distCurrent > 0 && distProposed !== null
      ? ((distCurrent - distProposed) / distCurrent) * 100
      : null;

  const capacityIssuesCount = useMemo(() => {
    const usedMap = new Map<string, number>();
    for (const lot of proposedLots) {
      usedMap.set(lot.location, (usedMap.get(lot.location) || 0) + lot.qty);
    }
    return locations.filter((l) => (usedMap.get(l.id) || 0) > l.capacity).length;
  }, [locations, proposedLots]);

  const stagedActions = useMemo(() => {
    const actions: { id: string; label: string; moves: ScenarioMove[] }[] = [];
    const handled = new Set<string>();
    for (const move of scenario.moves) {
      if (handled.has(move.id)) continue;
      const moves = move.swapGroup ? scenario.moves.filter((item) => item.swapGroup === move.swapGroup) : [move];
      moves.forEach((item) => handled.add(item.id));
      actions.push({ id: move.swapGroup || move.id, label: move.swapGroup ? "Swap" : "Move", moves });
    }
    return actions;
  }, [scenario.moves]);

  const moveDecisions = useMemo(() => {
    const decisions: Record<string, ReturnType<typeof evaluatePlacementVerdict>> = {};
    let prefix: ScenarioMove[] = [];
    for (const action of stagedActions) {
      const before = routeDistance(locations, positions, scenario.pickingPoint, scenario.dispatchPoint, picksAfterMoves(prefix));
      prefix = [...prefix, ...action.moves];
      const after = routeDistance(locations, positions, scenario.pickingPoint, scenario.dispatchPoint, picksAfterMoves(prefix));
      const decision = evaluatePlacementVerdict({ currentDistance: before, proposedDistance: after });
      decisions[action.id] = decision;
      for (const move of action.moves) decisions[move.id] = decision;
    }
    return decisions;
  }, [stagedActions, locations, positions, scenario.pickingPoint, scenario.dispatchPoint, picksAfterMoves]);

  const moveRows = useMemo(
    () => buildPlacementTableRows(stagedActions, (id) => state.products.find((product) => product.id === id)?.name || id, moveDecisions),
    [stagedActions, state.products, moveDecisions]
  );
  const overallVerdict = evaluatePlacementVerdict({ currentDistance: distCurrent, proposedDistance: distProposed });
  const metresNumber = Number(metresPerUnit);
  const metresScale = metresPerUnit.trim() !== "" && Number.isFinite(metresNumber) && metresNumber > 0 ? metresNumber : null;
  const speedNumber = Number(walkingSpeed);
  const walkingSpeedValue = walkingSpeed.trim() !== "" && Number.isFinite(speedNumber) && speedNumber > 0 ? speedNumber : null;
  const currentPickMinutes = estimatedPickMinutes(distCurrent, metresScale, walkingSpeedValue);
  const proposedPickMinutes = estimatedPickMinutes(distProposed, metresScale, walkingSpeedValue);
  const inputFingerprint = JSON.stringify({
    selectedWarehouse, rangeDays, zoneFilter, selectedProduct, currentBin, targetBin, moveQty, actionType,
    scenario, metresPerUnit, walkingSpeed,
  });
  const recommendationText = scenario.moves.length === 0
    ? "Add a safe move, then run the simulation to review its impact."
    : overallVerdict.verdict === "RECOMMEND"
      ? "The staged moves meet the travel-reduction threshold. Review them before exporting."
      : overallVerdict.verdict === "REVIEW"
        ? "The staged moves show a smaller positive travel reduction. Review the trade-off before exporting."
        : overallVerdict.verdict === "NO DATA"
          ? "Set Picking and Dispatch points and provide complete pick-history data to measure the staged moves."
          : "Review or remove moves that do not reduce estimated travel distance.";
  const liveResult = useMemo<LayoutRunResult>(() => ({
    currentDistance: distCurrent,
    proposedDistance: distProposed,
    savedPct: overallVerdict.savedPct,
    currentPickMinutes,
    proposedPickMinutes,
    capacityIssues: capacityIssuesCount,
    overallVerdict,
    moveRows,
    recommendation: recommendationText,
  }), [distCurrent, distProposed, overallVerdict, currentPickMinutes, proposedPickMinutes, capacityIssuesCount, moveRows, recommendationText]);
  const runner = useSimulationRunner<RunFingerprint, LayoutRunResult>({
    initialInputs: { value: "" },
    validate: () => ({}),
    compute: () => liveResult,
  });
  const results = runner.snapshot?.result ?? null;
  const resultsOutdated = !!runner.snapshot && runner.snapshot.inputs.value !== inputFingerprint;
  const canCompareOrExport = !!runner.snapshot && !resultsOutdated;

  function propose(next: ScenarioState) {
    setUndoStack((s) => [...s, clone(scenarioRef.current)]);
    setRedoStack([]);
    setScenario(next);
    setErrorMsg("");
  }

  function handleStage(sourceBin = currentBin, destinationBin = targetBin) {
    setErrorMsg("");
    setCurrentBin(sourceBin);
    setTargetBin(destinationBin);
    if (!sourceBin || !destinationBin) {
      setErrorMsg("Select both Current Bin and Target Bin.");
      return;
    }
    if (sourceBin === destinationBin) {
      setErrorMsg("Current Bin and Target Bin must be different.");
      return;
    }
    if (moveQty === null || moveQty <= 0) {
      setErrorMsg("Enter a valid quantity (> 0).");
      return;
    }

    const srcLots = proposedLots.filter(
      (l) => l.location === sourceBin && l.qty > l.reserved && (selectedProduct === "ALL" || l.product === selectedProduct)
    );
    if (!srcLots.length) {
      setErrorMsg("No unreserved stock in Current Bin.");
      return;
    }
    const lot = srcLots[0];

    try {
      let nextMoves: ScenarioMove[] = [];
      if (actionType === "swap") {
        const tgtLots = proposedLots.filter((l) => l.location === destinationBin && l.qty > l.reserved);
        if (!tgtLots.length) {
          setErrorMsg("Target Bin has no unreserved stock to swap.");
          return;
        }
        const group = crypto.randomUUID();
        nextMoves = [
          ...scenario.moves,
          { id: crypto.randomUUID(), lotId: lot.id, productId: lot.product, from: sourceBin, to: destinationBin, quantity: lot.qty - lot.reserved, swapGroup: group },
          { id: crypto.randomUUID(), lotId: tgtLots[0].id, productId: tgtLots[0].product, from: destinationBin, to: sourceBin, quantity: tgtLots[0].qty - tgtLots[0].reserved, swapGroup: group },
        ];
      } else {
        const qty = Math.min(moveQty, lot.qty - lot.reserved);
        nextMoves = [
          ...scenario.moves,
          { id: crypto.randomUUID(), lotId: lot.id, productId: lot.product, from: sourceBin, to: destinationBin, quantity: qty },
        ];
      }
      applyScenarioMoves(
        { locations, lots: baseLots, products: state.products, orders, receipts: state.receipts },
        nextMoves
      );
      propose({ ...clone(scenario), moves: nextMoves });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Unsafe move cannot be staged.");
    }
  }

  function handleRecommend() {
    setErrorMsg("");
    const srcLot = proposedLots.find((l) => l.qty > l.reserved);
    const tgtLoc = locations.find(
      (l) =>
        !l.blocked &&
        l.zone !== "QUARANTINE" &&
        l.id !== srcLot?.location &&
        !proposedLots.some((p) => p.location === l.id && p.qty > 0) &&
        srcLot &&
        l.capacity >= srcLot.qty - srcLot.reserved &&
        !mapPlacementIssue({ locations, lots: proposedLots, products: state.products, receipts: state.receipts }, srcLot, l)
    );
    if (!srcLot || !tgtLoc) {
      setErrorMsg("No safe recommendation available for current layout.");
      return;
    }
    const nextMoves = [
      ...scenario.moves,
      { id: crypto.randomUUID(), lotId: srcLot.id, productId: srcLot.product, from: srcLot.location, to: tgtLoc.id, quantity: srcLot.qty - srcLot.reserved },
    ];
    try {
      applyScenarioMoves({ locations, lots: baseLots, products: state.products, orders, receipts: state.receipts }, nextMoves);
      propose({ ...clone(scenario), moves: nextMoves });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Recommendation could not be staged.");
    }
  }

  function handleReset() {
    runner.reset({ value: "" });
    setScenario({ moves: [], pickingPoint: "", dispatchPoint: "" });
    setUndoStack([]);
    setRedoStack([]);
    setSelectedWarehouse(defaultWarehouse);
    setRangeDays(30);
    setZoneFilter("ALL");
    setSelectedProduct("ALL");
    setCurrentBin("");
    setTargetBin("");
    setMoveQty(1);
    setActionType("move");
    setMetresPerUnit("");
    setWalkingSpeed("");
    setMapMode("");
    setErrorMsg("");
  }

  function handleUndo() {
    if (!undoStack.length) return;
    const prev = undoStack.at(-1)!;
    setRedoStack((s) => [...s, clone(scenario)]);
    setUndoStack((s) => s.slice(0, -1));
    setScenario(prev);
  }

  function handleRedo() {
    if (!redoStack.length) return;
    const next = redoStack.at(-1)!;
    setUndoStack((s) => [...s, clone(scenario)]);
    setRedoStack((s) => s.slice(0, -1));
    setScenario(next);
  }

  function handleExport() {
    if (!canCompareOrExport || !results) return;
    const rows = [
      ["Module", "A. Warehouse Layout & Product Placement"],
      ["Warehouse", state.warehouses.find((item) => item.id === selectedWarehouse)?.name || selectedWarehouse],
      ["Pick history range", `${rangeDays} days`],
      ["Metres per layout unit", metresPerUnit || "No data"],
      ["Walking speed (m/min)", walkingSpeed || "No data"],
      ["Current distance", results.currentDistance === null ? "No data" : `${results.currentDistance} layout units`],
      ["Proposed distance", results.proposedDistance === null ? "No data" : `${results.proposedDistance} layout units`],
      ["Distance saved", results.savedPct === null ? "No data" : `${results.savedPct.toFixed(1)}%`],
      ["Overall verdict", results.overallVerdict.verdict],
      ["Overall reason", results.overallVerdict.reason],
      [],
      ["Action", "Product", "From Bin", "To Bin", "Quantity", "Verdict", "Reason"],
      ...results.moveRows.map((row) => [row.action, row.product, formatBinLabel(row.from), formatBinLabel(row.to), String(row.units), row.verdict, row.reason]),
    ];
    const csv = rows.map((r) => r.map((c) => `"${c.replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "warehouse-layout-proposed-moves.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function runSimulation() {
    setErrorMsg("");
    runner.setCompareMode(false);
    runner.runWith({ value: inputFingerprint });
  }

  const resultForDisplay = results;
  const maxDistance = Math.max(1, results?.currentDistance || 0, results?.proposedDistance || 0);
  const maxTime = Math.max(1, results?.currentPickMinutes || 0, results?.proposedPickMinutes || 0);
  const barWidth = (value: number | null, max: number) => value === null ? "0%" : `${Math.max(value > 0 ? 1 : 0, value / max * 100)}%`;
  const verdictClass = results?.overallVerdict.verdict === "BLOCK" || results?.overallVerdict.verdict === "NOT RECOMMENDED"
    ? styles.recBlock
    : results?.overallVerdict.verdict === "RECOMMEND"
      ? styles.recHealthy
      : styles.recWarning;

  return (
    <div className={styles.container}>
      <SimulatorHeader
        title="Warehouse Layout & Product Placement"
        description="Review pick activity and stage safe product moves across the warehouse layout."
        activeModule={activeModule} onModuleChange={onModuleChange} modules={modules}
        selectedWarehouse={selectedWarehouse} onWarehouseChange={setSelectedWarehouse} warehouses={state.warehouses}
        onRun={runSimulation} onReset={handleReset} compareMode={runner.compareMode}
        onToggleCompare={() => runner.setCompareMode((value) => !value)}
        canCompareOrExport={canCompareOrExport} onExport={handleExport}
        primaryActionLabel="Run Simulation" showCompare
        headerExtras={<button type="button" className={headerStyles.secondaryButton} onClick={handleRecommend}><Sparkles size={14} /> Recommend</button>}
        onUndo={handleUndo} onRedo={handleRedo} canUndo={undoStack.length > 0} canRedo={redoStack.length > 0}
      />
      <section className={`${styles.inputsBar} ${styles.inputsBarNine}`} aria-label="Layout placement inputs">
        <div className={styles.inputGroup}><label>Date range <span className={styles.inputBadge}>Filter</span></label><select value={rangeDays} onChange={(e) => setRangeDays(Number(e.target.value))} aria-label="Date range"><option value={30}>30 days</option><option value={60}>60 days</option><option value={90}>90 days</option></select></div>
        <div className={styles.inputGroup}><label>Zone <span className={styles.inputBadge}>Filter</span></label><select value={zoneFilter} onChange={(e) => setZoneFilter(e.target.value)}>{availableZones.map((z) => <option key={z} value={z}>{z === "ALL" ? "All Zones" : `Zone ${z}`}</option>)}</select></div>
        <div className={styles.inputGroup}><label>Product <span className={styles.inputBadge}>Filter</span></label><select value={selectedProduct} onChange={(e) => setSelectedProduct(e.target.value)}><option value="ALL">All Products</option>{state.products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <div className={styles.inputGroup}><label>Current Bin</label><select value={currentBin} onChange={(e) => setCurrentBin(e.target.value)}><option value="">Select bin...</option>{locations.map((l) => <option key={l.id} value={l.id}>{formatBinLabel(l.id)}</option>)}</select></div>
        <div className={styles.inputGroup}><label>Target Bin</label><select value={targetBin} onChange={(e) => setTargetBin(e.target.value)}><option value="">Select bin...</option>{locations.map((l) => <option key={l.id} value={l.id}>{formatBinLabel(l.id)}</option>)}</select></div>
        <div className={styles.inputGroup}><label>Quantity <span className={styles.inputBadge}>Assumption</span></label><input type="number" min={1} value={moveQty ?? ""} onChange={(e) => setMoveQty(e.target.value === "" ? null : Number(e.target.value))} /></div>
        <div className={styles.inputGroup}><label>Action <span className={styles.inputBadge}>Filter</span></label><select value={actionType} onChange={(e) => setActionType(e.target.value as "move" | "swap")}><option value="move">Move</option><option value="swap">Swap</option></select></div>
        <div className={styles.inputGroup}><label>Metres per layout unit <span className={styles.inputBadge}>Assumption</span></label><input type="number" min="0.001" step="any" value={metresPerUnit} onChange={(e) => setMetresPerUnit(e.target.value)} placeholder="Enter scale" /></div>
        <div className={styles.inputGroup}><label>Walking speed (m/min) <span className={styles.inputBadge}>Assumption</span></label><input type="number" min="0.001" step="any" value={walkingSpeed} onChange={(e) => setWalkingSpeed(e.target.value)} placeholder="Enter speed" /></div>
      </section>
      {resultsOutdated && <div className={`${styles.statusBanner} ${styles.statusBannerWarn}`} role="status">Inputs changed – run again</div>}
      {errorMsg && <div className={`${styles.blockedNote} ${styles.criticalNote}`} role="alert">{errorMsg}</div>}
      <section className={`${styles.kpis} ${resultsOutdated ? styles.dimmedResults : ""}`} aria-label="Layout KPIs">
        <article className={styles.kpiCard}><span className={styles.kpiIcon}><MapPin size={20} /></span><small className={styles.kpiLabel}>Travel Distance</small><strong className={styles.kpiValue}>{results ? results.proposedDistance === null ? "No data" : `${results.proposedDistance.toFixed(1)} units` : "—"}</strong><span className={styles.kpiCaption}>{results ? `Current: ${results.currentDistance === null ? "No data" : `${results.currentDistance.toFixed(1)} units`}` : "Run simulation to calculate"}</span></article>
        <article className={styles.kpiCard}><span className={styles.kpiIcon}><BarChart3 size={20} /></span><small className={styles.kpiLabel}>Pick Time</small><strong className={styles.kpiValue}>{results ? results.proposedPickMinutes === null ? "No data" : `${results.proposedPickMinutes.toFixed(1)} min` : "—"}</strong><span className={styles.kpiCaption}>{results ? "Estimated from distance, scale and walking speed" : "Run simulation to calculate"}</span></article>
        <article className={styles.kpiCard}><span className={styles.kpiIcon}><CheckCircle2 size={20} /></span><small className={styles.kpiLabel}>Distance Saved</small><strong className={styles.kpiValue}>{results ? results.savedPct === null ? "No data" : `${results.savedPct.toFixed(1)}%` : "—"}</strong><span className={styles.kpiCaption}>{results ? "Change in estimated pick distance" : "Run simulation to calculate"}</span></article>
        <article className={styles.kpiCard}><span className={styles.kpiIcon}><AlertTriangle size={20} /></span><small className={styles.kpiLabel}>Capacity Issues</small><strong className={styles.kpiValue}>{results ? results.capacityIssues : "—"}</strong><span className={styles.kpiCaption}>{results ? "Over-capacity bins in proposed layout" : "Run simulation to calculate"}</span></article>
      </section>
      <div className={`${styles.body} ${styles.layoutBody} ${resultsOutdated ? styles.dimmedResults : ""}`}>
        <section className={`${styles.panel} ${styles.layoutMapPanel}`}>
          <div className={styles.panelHead}><h3><Warehouse size={14} /> Warehouse Layout ({runner.compareMode ? "Current" : "Proposed"})</h3><div style={{ display:"flex", flexWrap:"wrap", gap:6, alignItems:"center", justifyContent:"flex-end" }}>
            <button type="button" className={headerStyles.secondaryButton} onClick={() => { setZoneFilter("ALL"); setPositions({}); }}><Maximize2 size={12} /> Fit</button>
            <button type="button" className={`${headerStyles.secondaryButton} ${mapMode === "pick" ? headerStyles.activeButton : ""}`} aria-pressed={mapMode === "pick"} onClick={() => setMapMode(mapMode === "pick" ? "" : "pick")}><MapPin size={12} /> Picking</button>
            <button type="button" className={`${headerStyles.secondaryButton} ${mapMode === "dispatch" ? headerStyles.activeButton : ""}`} aria-pressed={mapMode === "dispatch"} onClick={() => setMapMode(mapMode === "dispatch" ? "" : "dispatch")}><MapPin size={12} /> Dispatch</button>
          </div></div>
          <div className={`${styles.mapScroll} ${styles.compactMapScroll}`}><SimulationWarehouseMap state={state} warehouse={selectedWarehouse === "ALL" ? state.warehouses[0]?.id || "" : selectedWarehouse} lots={runner.compareMode ? baseLots : proposedLots} changed={!runner.compareMode ? changed : new Set()} selected={currentBin} pickingPoint={scenario.pickingPoint} dispatchPoint={scenario.dispatchPoint} colorMode="occupancy" zoneFilter={zoneFilter} moves={!runner.compareMode ? scenario.moves : []} pickCounts={runner.compareMode ? picksByLocation : movedPicks} compactLayout
            onSelect={(loc) => { if (mapMode === "pick") { propose({ ...clone(scenario), pickingPoint: loc.id }); setMapMode(""); } else if (mapMode === "dispatch") { propose({ ...clone(scenario), dispatchPoint: loc.id }); setMapMode(""); } else if (!currentBin) setCurrentBin(loc.id); else setTargetBin(loc.id); }}
            onDropLocation={(from, to) => handleStage(from, to)} onMeasure={positionsStable} /></div>
        </section>
        <aside className={styles.sideCol}>
          <section className={styles.panel}><div className={styles.panelHead}><h3><BarChart3 size={14} /> Current vs Proposed distance &amp; time</h3></div>
            {!results ? <p className={styles.supportText}>Run Simulation to see distance and time comparisons.</p> : <div className={styles.barCompare}>
              {runner.compareMode && <div className={styles.barRow}><div className={styles.barLabel}><span>Distance · Current</span><span>{results.currentDistance === null ? "No data" : `${results.currentDistance.toFixed(1)} layout units`}</span></div><div className={styles.barTrack}><div className={`${styles.barFill} ${styles.barFillMuted}`} style={{ width:barWidth(results.currentDistance,maxDistance) }} /></div></div>}
              <div className={styles.barRow}><div className={styles.barLabel}><span>Distance · Proposed</span><span>{results.proposedDistance === null ? "No data" : `${results.proposedDistance.toFixed(1)} layout units`}</span></div><div className={styles.barTrack}><div className={`${styles.barFill} ${styles.barFillProjected}`} style={{ width:barWidth(results.proposedDistance,maxDistance) }} /></div></div>
              {runner.compareMode && <div className={styles.barRow}><div className={styles.barLabel}><span>Pick time · Current</span><span>{results.currentPickMinutes === null ? "No data" : `${results.currentPickMinutes.toFixed(1)} min`}</span></div><div className={styles.barTrack}><div className={`${styles.barFill} ${styles.barFillMuted}`} style={{ width:barWidth(results.currentPickMinutes,maxTime) }} /></div></div>}
              <div className={styles.barRow}><div className={styles.barLabel}><span>Pick time · Proposed</span><span>{results.proposedPickMinutes === null ? "No data" : `${results.proposedPickMinutes.toFixed(1)} min`}</span></div><div className={styles.barTrack}><div className={`${styles.barFill} ${styles.barFillProjected}`} style={{ width:barWidth(results.proposedPickMinutes,maxTime) }} /></div></div>
            </div>}
          </section>
          <section className={styles.panel}><div className={styles.panelHead}><h3>Staged moves <span>{scenario.moves.length}</span></h3><button type="button" className={headerStyles.secondaryButton} onClick={() => handleStage()} disabled={!currentBin || !targetBin}>Add Move</button></div>
            {scenario.moves.length ? <div className={styles.compareGrid}>{stagedActions.map((action) => { const row=results?.moveRows.find((item) => item.actionId === action.id); return <div key={action.id} className={styles.compareCol}><strong>{action.label}: {action.moves.map((m) => state.products.find((p) => p.id === m.productId)?.name || m.productId).join(" / ")}</strong><span>{action.moves.map((m) => `${formatBinLabel(m.from)} → ${formatBinLabel(m.to)} (${m.quantity})`).join("; ")}</span>{row && <><span>Verdict: {row.verdict}</span><span>{row.reason}</span></>}<button type="button" className={headerStyles.secondaryButton} aria-label={`Remove ${action.label.toLowerCase()}`} onClick={() => propose({ ...clone(scenario), moves:scenario.moves.filter((m) => !action.moves.some((item) => item.id === m.id)) })}><X size={14} /> Remove</button></div>; })}</div> : <p className={styles.supportText}>No moves staged yet.</p>}
          </section>
          {results && <div className={`${styles.recCard} ${verdictClass}`}><div className={styles.recTitle}>{results.overallVerdict.verdict === "RECOMMEND" ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}<span>{results.overallVerdict.verdict}</span></div><p className={styles.recReason}>{results.overallVerdict.reason}</p><p className={styles.recReason}>{results.recommendation}</p></div>}
        </aside>
      </div>
    </div>
  );
}
