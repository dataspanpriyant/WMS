"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Columns2,
  Gauge,
  TrendingUp,
  Warehouse,
} from "lucide-react";
import type { State } from "@/lib/wms";
import {
  DEFAULT_CAPACITY_THRESHOLDS,
  prefillInboundFromPOs,
  simulateCapacity,
  type CapacityInputs,
  type CapacitySimulationResult,
} from "@/lib/capacity-simulation";
import { useSimulationRunner } from "@/lib/use-simulation-runner";
import { SimulatorHeader, type ModuleOption } from "./simulator-header";
import { SimulationWarehouseMap } from "./warehouse-space-map";
import styles from "./decision-simulator-enterprise.module.css";

const fmt = new Intl.NumberFormat("en-IN");

type CapacityDraft = {
  warehouseScope: string;
  zoneFilter: string;
  rackFilter: string;
  periodDays: number | null;
  inboundQty: number | null;
  inboundManual: boolean;
  outboundQty: number | null;
  addedRacks: number | null;
  capacityPerAddedRack: number;
  thresholds: typeof DEFAULT_CAPACITY_THRESHOLDS;
};

export default function CapacitySimulator({
  state,
  warehouseScope,
  activeModule = "capacity",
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
    | "purchaseOrders"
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
  const defaultWh = warehouseScope !== "ALL" ? warehouseScope : state.warehouses[0]?.id || "ALL";
  const [showThresholds, setShowThresholds] = useState(false);

  const makeDefaults = (wh: string): CapacityDraft => ({
    warehouseScope: wh,
    zoneFilter: "ALL",
    rackFilter: "ALL",
    periodDays: 30,
    inboundQty: prefillInboundFromPOs(state.purchaseOrders || [], wh, 30).inboundQty,
    inboundManual: false,
    outboundQty: 0,
    addedRacks: 0,
    capacityPerAddedRack: 200,
    thresholds: { ...DEFAULT_CAPACITY_THRESHOLDS },
  });

  const {
    draft,
    setDraft,
    snapshot,
    isDirty,
    errors,
    compareMode,
    setCompareMode,
    canCompareOrExport,
    run,
    reset,
  } = useSimulationRunner<CapacityDraft, CapacitySimulationResult>({
    initialInputs: makeDefaults(defaultWh),
    validate: (d) => {
      const errs: Record<string, string> = {};
      if (d.periodDays === null || d.periodDays < 1) errs.periodDays = "Min 1 day";
      if (d.inboundQty === null || d.inboundQty < 0) errs.inboundQty = "Required (>= 0)";
      if (d.outboundQty === null || d.outboundQty < 0) errs.outboundQty = "Required (>= 0)";
      if (d.addedRacks === null || d.addedRacks < 0) errs.addedRacks = "Required (>= 0)";
      const t = d.thresholds;
      if (t.healthyMin < 0 || t.warning <= t.healthyMin || t.critical <= t.warning || t.block < t.critical) {
        errs.thresholds = "Must satisfy 0 <= Healthy < Warning < Critical <= Block";
      }
      return errs;
    },
    compute: (d) => {
      const inputs: CapacityInputs = {
        warehouseScope: d.warehouseScope,
        zoneFilter: d.zoneFilter,
        rackFilter: d.rackFilter,
        periodDays: d.periodDays!,
        inboundQty: d.inboundQty!,
        outboundQty: d.outboundQty!,
        addedRacks: d.addedRacks!,
        capacityPerAddedRack: d.capacityPerAddedRack,
        thresholds: d.thresholds,
      };
      return simulateCapacity(state.locations, state.lots, inputs);
    },
  });

  const poPrefill = useMemo(
    () =>
      prefillInboundFromPOs(
        state.purchaseOrders || [],
        draft.warehouseScope,
        draft.periodDays ?? 30
      ),
    [state.purchaseOrders, draft.warehouseScope, draft.periodDays]
  );

  const availableZones = useMemo(() => {
    const zones = new Set<string>();
    for (const loc of state.locations) {
      if (draft.warehouseScope !== "ALL" && loc.warehouse !== draft.warehouseScope) continue;
      if (loc.zone) zones.add(loc.zone);
    }
    return ["ALL", ...Array.from(zones).sort()];
  }, [state.locations, draft.warehouseScope]);

  const availableRacks = useMemo(() => {
    const racks = new Set<string>();
    for (const loc of state.locations) {
      if (draft.warehouseScope !== "ALL" && loc.warehouse !== draft.warehouseScope) continue;
      if (draft.zoneFilter !== "ALL" && (loc.zone || "General") !== draft.zoneFilter) continue;
      if (loc.rack) racks.add(loc.rack);
    }
    return ["ALL", ...Array.from(racks).sort()];
  }, [state.locations, draft.warehouseScope, draft.zoneFilter]);

  function handleExport() {
    if (!snapshot || isDirty) return;
    const r = snapshot.result;
    const i = snapshot!.inputs;
    const whName =
      i.warehouseScope === "ALL"
        ? "All warehouses"
        : state.warehouses.find((w) => w.id === i.warehouseScope)?.name || i.warehouseScope;

    const rows = [
      ["Module", "B. Warehouse Capacity Planning"],
      ["Warehouse", whName],
      ["Run Date/Time", snapshot.ranAt],
      ["Inputs", `Zone=${i.zoneFilter}, Rack=${i.rackFilter}, Period=${i.periodDays}d, Inbound=${i.inboundQty}u, Outbound=${i.outboundQty}u, AddedRacks=${i.addedRacks}`],
      ["Thresholds", `Block>${i.thresholds.block}%, Critical>${i.thresholds.critical}%, Warning>=${i.thresholds.warning}%, Healthy>=${i.thresholds.healthyMin}%`],
      ["Recommendation", `${r.recommendation.band}: ${r.recommendation.title} — ${r.recommendation.reason}`],
      [],
      ["Metric", "Current", "Projected", "Unit"],
      ["Usable Capacity", String(r.usableCapacity), String(r.projectedCapacity), "units"],
      ["Used Stock", String(r.usedUnits), String(r.projectedUsedUnits), "units"],
      ["Free Space", String(r.freeSpace), String(r.projectedFreeSpace), "units"],
      [
        "Utilisation %",
        r.currentPct === null ? "No data" : r.currentPct.toFixed(1),
        r.projectedPct === null ? "No data" : r.projectedPct.toFixed(1),
        "%",
      ],
      [
        "Days to Full",
        "—",
        r.daysToFullStatus === "Days" && r.daysToFull !== null
          ? r.daysToFull.toFixed(1)
          : r.daysToFullStatus,
        "days",
      ],
      ["Critical Zones", "—", String(r.criticalZonesCount), "zones"],
    ];
    const csv = rows.map((row) => row.map((c) => `"${c.replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "capacity-planning-simulation.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  const result = snapshot?.result ?? null;
  const recClass =
    result?.band === "Block"
      ? styles.recBlock
      : result?.band === "Critical"
      ? styles.recCritical
      : result?.band === "Warning"
      ? styles.recWarning
      : result?.band === "Healthy"
      ? styles.recHealthy
      : styles.recConsolidate;

  return (
    <div className={styles.container}>
      <SimulatorHeader
        title="Warehouse Capacity Planning"
        description="Assess current storage, inbound/outbound demand and projected capacity pressure."
        activeModule={activeModule}
        onModuleChange={onModuleChange}
        modules={modules}
        selectedWarehouse={draft.warehouseScope}
        onWarehouseChange={(wh) =>
          setDraft((prev) => ({
            ...prev,
            warehouseScope: wh,
            zoneFilter: "ALL",
            rackFilter: "ALL",
            inboundQty: prev.inboundManual
              ? prev.inboundQty
              : prefillInboundFromPOs(state.purchaseOrders || [], wh, prev.periodDays ?? 30).inboundQty,
          }))
        }
        warehouses={state.warehouses}
        onRun={run}
        onReset={() => reset(makeDefaults(defaultWh))}
        compareMode={compareMode}
        onToggleCompare={() => canCompareOrExport && setCompareMode((v) => !v)}
        canCompareOrExport={canCompareOrExport}
        onExport={handleExport}
        showThresholds={showThresholds}
        onToggleThresholds={() => setShowThresholds((v) => !v)}
      />

      <section className={styles.inputsBar} aria-label="Capacity simulation inputs">
        <div className={styles.inputGroup}>
          <label>Zone <span className={styles.inputBadge}>Filter</span></label>
          <select value={draft.zoneFilter} onChange={(e) => setDraft({ ...draft, zoneFilter: e.target.value, rackFilter: "ALL" })}>
            {availableZones.map((z) => <option key={z} value={z}>{z === "ALL" ? "All zones" : `Zone ${z}`}</option>)}
          </select>
        </div>
        <div className={styles.inputGroup}>
          <label>Rack <span className={styles.inputBadge}>Filter</span></label>
          <select value={draft.rackFilter} onChange={(e) => setDraft({ ...draft, rackFilter: e.target.value })}>
            {availableRacks.map((r) => <option key={r} value={r}>{r === "ALL" ? "All racks" : `Rack ${r}`}</option>)}
          </select>
        </div>
        <div className={styles.inputGroup}>
          <label>Period (days) <span className={styles.inputBadge}>Assumption</span></label>
          <input type="number" min={1} value={draft.periodDays ?? ""} onChange={(e) => {
            const p = e.target.value === "" ? null : Number(e.target.value);
            setDraft((prev) => ({ ...prev, periodDays: p, inboundQty: !prev.inboundManual && p !== null && p >= 1 ? prefillInboundFromPOs(state.purchaseOrders || [], prev.warehouseScope, p).inboundQty : prev.inboundQty }));
          }} />
          {errors.periodDays && <span className={styles.fieldError}>{errors.periodDays}</span>}
        </div>
        <div className={styles.inputGroup}>
          <label>Inbound (units) <span className={`${styles.inputBadge} ${!draft.inboundManual ? styles.inputBadgeAuto : ""}`}>{draft.inboundManual ? "Manual" : "Open POs"}</span></label>
          <input type="number" min={0} value={draft.inboundQty ?? ""} onChange={(e) => setDraft({ ...draft, inboundManual: true, inboundQty: e.target.value === "" ? null : Number(e.target.value) })} />
          {errors.inboundQty && <span className={styles.fieldError}>{errors.inboundQty}</span>}
        </div>
        <div className={styles.inputGroup}>
          <label>Outbound (units) <span className={styles.inputBadge}>Assumption</span></label>
          <input type="number" min={0} value={draft.outboundQty ?? ""} onChange={(e) => setDraft({ ...draft, outboundQty: e.target.value === "" ? null : Number(e.target.value) })} />
          {errors.outboundQty && <span className={styles.fieldError}>{errors.outboundQty}</span>}
        </div>
        <div className={styles.inputGroup}>
          <label>Added racks (+{draft.capacityPerAddedRack} units) <span className={styles.inputBadge}>Assumption</span></label>
          <input type="number" min={0} value={draft.addedRacks ?? ""} onChange={(e) => setDraft({ ...draft, addedRacks: e.target.value === "" ? null : Number(e.target.value) })} />
          {errors.addedRacks && <span className={styles.fieldError}>{errors.addedRacks}</span>}
        </div>
      </section>

      {showThresholds && (
        <section className={styles.thresholdsBar} aria-label="Configurable capacity thresholds">
          <div className={styles.inputGroup}><label>Block (&gt; %)</label><input type="number" value={draft.thresholds.block} onChange={(e) => setDraft({ ...draft, thresholds: { ...draft.thresholds, block: Number(e.target.value) } })} /></div>
          <div className={styles.inputGroup}><label>Critical (&gt; %)</label><input type="number" value={draft.thresholds.critical} onChange={(e) => setDraft({ ...draft, thresholds: { ...draft.thresholds, critical: Number(e.target.value) } })} /></div>
          <div className={styles.inputGroup}><label>Warning (&gt;= %)</label><input type="number" value={draft.thresholds.warning} onChange={(e) => setDraft({ ...draft, thresholds: { ...draft.thresholds, warning: Number(e.target.value) } })} /></div>
          <div className={styles.inputGroup}><label>Healthy minimum (&gt;= %)</label><input type="number" value={draft.thresholds.healthyMin} onChange={(e) => setDraft({ ...draft, thresholds: { ...draft.thresholds, healthyMin: Number(e.target.value) } })} /></div>
          {errors.thresholds && <span className={styles.fieldError}>{errors.thresholds}</span>}
        </section>
      )}

      {!snapshot && <div className={styles.statusBanner}>Run the simulation to view capacity KPIs, heatmap, trend and recommendation.</div>}
      {snapshot && isDirty && <div className={`${styles.statusBanner} ${styles.statusBannerWarn}`}>Inputs changed — run again to refresh results, comparison and export.</div>}
      {poPrefill.overdueCount > 0 && <div className={styles.blockedNote}><strong>Warning · Overdue POs ({poPrefill.overdueCount}):</strong> {fmt.format(poPrefill.overdueQty)} units are past the expected date and excluded from period inbound prefill.</div>}

      {result && (
        <div className={`${styles.results} ${isDirty ? styles.dimmedResults : ""}`}>
          {result.outboundError && <div className={`${styles.blockedNote} ${styles.criticalNote}`}><strong>Critical · Validation:</strong> {result.outboundError}</div>}
          <section className={styles.kpis} aria-label="Capacity planning KPIs">
            <article className={styles.kpiCard}>
              <span className={styles.kpiIcon}><BarChart3 size={20} /></span>
              <small className={styles.kpiLabel}>Projected utilization</small>
              <strong className={styles.kpiValue}>{result.projectedPct === null ? "No data" : `${result.projectedPct.toFixed(1)}%`}</strong>
              <span className={styles.kpiCaption}>Current {result.currentPct === null ? "No data" : `${result.currentPct.toFixed(1)}%`} · {result.band} status</span>
            </article>
            <article className={styles.kpiCard}>
              <span className={styles.kpiIcon}><Warehouse size={20} /></span>
              <small className={styles.kpiLabel}>Free space</small>
              <strong className={styles.kpiValue}>{result.usableCapacity === 0 ? "No data" : `${fmt.format(result.projectedFreeSpace)} units`}</strong>
              <span className={styles.kpiCaption}>Current {fmt.format(result.freeSpace)} / {fmt.format(result.usableCapacity)} units</span>
            </article>
            <article className={styles.kpiCard}>
              <span className={styles.kpiIcon}><Gauge size={20} /></span>
              <small className={styles.kpiLabel}>Time to capacity threshold</small>
              <strong className={styles.kpiValue}>{result.daysToFullStatus === "Days" && result.daysToFull !== null ? `${result.daysToFull.toFixed(1)} days` : result.daysToFullStatus}</strong>
              <span className={styles.kpiCaption}>Net inflow {result.dailyNetInflow === null ? "No data" : `${result.dailyNetInflow >= 0 ? "+" : ""}${result.dailyNetInflow.toFixed(1)} units/day`}</span>
            </article>
            <article className={styles.kpiCard}>
              <span className={styles.kpiIcon}><AlertTriangle size={20} /></span>
              <small className={styles.kpiLabel}>Critical zones</small>
              <strong className={styles.kpiValue}>{result.criticalZonesCount}</strong>
              <span className={styles.kpiCaption}>Projected utilization above {snapshot!.inputs.thresholds.critical}%</span>
            </article>
          </section>

          <div className={styles.body}>
            <section className={styles.panel}>
              <div className={styles.panelHead}>
                <h3><Warehouse size={17} /> Capacity heatmap</h3>
                <span>{result.usableCapacity > 0 ? `${fmt.format(result.usedUnits)} / ${fmt.format(result.usableCapacity)} units used` : "No usable locations"}</span>
              </div>
              <div className={styles.mapScroll}>
                <SimulationWarehouseMap
                  state={state}
                  warehouse={snapshot!.inputs.warehouseScope === "ALL" ? state.warehouses[0]?.id || "" : snapshot!.inputs.warehouseScope}
                  lots={state.lots}
                  changed={new Set()}
                  selected=""
                  pickingPoint=""
                  dispatchPoint=""
                  colorMode="occupancy"
                  zoneFilter={snapshot!.inputs.zoneFilter}
                  onSelect={() => {}}
                  onDropLocation={() => {}}
                  onMeasure={() => {}}
                />
              </div>
            </section>

            <aside className={styles.sideCol}>
              {compareMode && (
                <section className={styles.panel}>
                  <div className={styles.panelHead}><h3><Columns2 size={16} /> Current vs projected</h3></div>
                  <div className={styles.compareGrid}>
                    <div className={styles.compareCol}><h4>Current</h4><span>Used: {fmt.format(result.usedUnits)} units</span><span>Capacity: {fmt.format(result.usableCapacity)} units</span><span>Utilization: {result.currentPct === null ? "No data" : `${result.currentPct.toFixed(1)}%`}</span></div>
                    <div className={styles.compareCol}><h4>Projected</h4><span>Used: {fmt.format(result.projectedUsedUnits)} units</span><span>Capacity: {fmt.format(result.projectedCapacity)} units</span><span>Utilization: {result.projectedPct === null ? "No data" : `${result.projectedPct.toFixed(1)}%`}</span></div>
                  </div>
                </section>
              )}

              <section className={styles.panel}>
                <div className={styles.panelHead}><h3><BarChart3 size={16} /> Current vs projected utilization</h3><span>Percent of usable capacity</span></div>
                <div className={styles.barCompare}>
                  <div className={styles.barRow}>
                    <div className={styles.barLabel}><span>Current · {fmt.format(result.usedUnits)} units</span><strong>{result.currentPct === null ? "No data" : `${result.currentPct.toFixed(1)}%`}</strong></div>
                    <div className={styles.barTrack}><div className={styles.barFill} style={{ width: `${Math.min(100, Math.max(0, result.currentPct || 0))}%` }} /></div>
                  </div>
                  <div className={styles.barRow}>
                    <div className={styles.barLabel}><span>Projected · {fmt.format(result.projectedUsedUnits)} units</span><strong>{result.projectedPct === null ? "No data" : `${result.projectedPct.toFixed(1)}%`}</strong></div>
                    <div className={styles.barTrack}><div className={`${styles.barFill} ${styles.barFillProjected}`} style={{ width: `${Math.min(100, Math.max(0, result.projectedPct || 0))}%` }} /></div>
                  </div>
                </div>
              </section>

              <section className={styles.panel}>
                <div className={styles.panelHead}><h3><TrendingUp size={16} /> Projected capacity trend</h3><span>30 days · utilization</span></div>
                <div className={styles.trendGrid} role="img" aria-label="Projected capacity utilization trend across 30 days">
                  {result.trend.map((pt) => {
                    const heightPct = pt.projectedPct === null ? 0 : Math.min(100, Math.max(4, pt.projectedPct));
                    const tone = pt.projectedPct !== null && pt.projectedPct >= snapshot!.inputs.thresholds.critical ? styles.trendBarCritical : pt.projectedPct !== null && pt.projectedPct >= snapshot!.inputs.thresholds.warning ? styles.trendBarWarning : "";
                    return <div className={styles.trendCol} key={pt.day} title={`Day ${pt.day}: ${pt.projectedPct === null ? "No data" : `${pt.projectedPct.toFixed(1)}% utilization`}`}><span className={styles.trendPct}>{pt.projectedPct === null ? "-" : `${Math.round(pt.projectedPct)}%`}</span><div className={`${styles.trendBar} ${tone}`} style={{ height: `${heightPct}%` }} /><span className={styles.trendDay}>D{pt.day}</span></div>;
                  })}
                </div>
                <div className={styles.trendLegend} aria-label="Capacity threshold legend">
                  <span className={styles.legendKey}><i className={styles.legendSwatch} /> Healthy &lt; {snapshot!.inputs.thresholds.warning}%</span>
                  <span className={styles.legendKey}><i className={`${styles.legendSwatch} ${styles.legendWarning}`} /> Warning ≥ {snapshot!.inputs.thresholds.warning}%</span>
                  <span className={styles.legendKey}><i className={`${styles.legendSwatch} ${styles.trendBarCritical}`} /> Critical ≥ {snapshot!.inputs.thresholds.critical}% · Block &gt; {snapshot!.inputs.thresholds.block}%</span>
                </div>
              </section>

              {result.blockedUnits > 0 && <div className={`${styles.blockedNote} ${styles.criticalNote}`}><strong>Critical · Blocked locations:</strong> {fmt.format(result.blockedUnits)} stored units are excluded from usable capacity.</div>}

              <section className={`${styles.recCard} ${recClass}`} aria-label="Capacity recommendation">
                <div className={styles.recTitle}>
                  {result.band === "Healthy" ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                  <span>{result.band} · {result.recommendation.title}</span>
                </div>
                <p className={styles.recReason}>{result.recommendation.reason}</p>
              </section>
            </aside>
          </div>
        </div>
      )}
    </div>
  );
}