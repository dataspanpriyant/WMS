"use client";

import { useState } from "react";
import { AlertTriangle, BarChart3, CheckCircle2, PackageX } from "lucide-react";
import type { State } from "@/lib/wms";
import {
  DEFAULT_ORDER_THRESHOLDS,
  simulateOrderVolume,
  type OrderLoadBand,
  type OrderVolumeInputs,
  type OrderVolumeResult,
} from "@/lib/order-volume-simulation";
import { useSimulationRunner } from "@/lib/use-simulation-runner";
import { SimulatorHeader, type ModuleOption } from "./simulator-header";
import styles from "./decision-simulator-enterprise.module.css";

const fmt = new Intl.NumberFormat("en-IN");

function bandColor(band: OrderLoadBand): string {
  switch (band) {
    case "Overload":
    case "No capacity":
      return "var(--dp-red)";
    case "Warning":
      return "var(--dp-amber)";
    case "OK":
      return "var(--dp-green)";
    default:
      return "var(--dp-muted)";
  }
}

type OrderDraft = {
  warehouseScope: string;
  growthPct: number | null;
  historyWindowDays: number | null;
  forecastPeriodDays: number | null;
  pickers: number | null;
  shiftHoursPerDay: number | null;
  productivePct: number | null;
  pickRatePerHour: number | null;
  thresholds: typeof DEFAULT_ORDER_THRESHOLDS;
};

export default function OrderVolumeSimulator({
  state,
  warehouseScope,
  activeModule = "orders",
  onModuleChange,
  modules = [],
}: {
  state: Pick<State, "products" | "warehouses" | "lots" | "orders">;
  warehouseScope: string;
  activeModule?: string;
  onModuleChange?: (mod: string) => void;
  modules?: ModuleOption[];
}) {
  const defaultWh = warehouseScope !== "ALL" ? warehouseScope : state.warehouses[0]?.id || "ALL";
  const [showThresholds, setShowThresholds] = useState(false);

  const makeDefaults = (wh: string): OrderDraft => ({
    warehouseScope: wh,
    growthPct: 0,
    historyWindowDays: 30,
    forecastPeriodDays: 14,
    pickers: 4,
    shiftHoursPerDay: 8,
    productivePct: 85,
    pickRatePerHour: 60,
    thresholds: { ...DEFAULT_ORDER_THRESHOLDS },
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
  } = useSimulationRunner<OrderDraft, OrderVolumeResult>({
    initialInputs: makeDefaults(defaultWh),
    validate: (d) => {
      const errs: Record<string, string> = {};
      if (d.growthPct === null) errs.growthPct = "Required";
      if (d.historyWindowDays === null || d.historyWindowDays < 1) errs.historyWindowDays = "Min 1 day";
      if (d.forecastPeriodDays === null || d.forecastPeriodDays < 1) errs.forecastPeriodDays = "Min 1 day";
      if (d.productivePct === null || d.productivePct < 0 || d.productivePct > 100) {
        errs.productivePct = "0–100%";
      }
      if (d.thresholds.warning < 0 || d.thresholds.overload <= d.thresholds.warning) {
        errs.thresholds = "Must satisfy 0 <= Warning < Overload";
      }
      return errs;
    },
    compute: (d) => {
      const inputs: OrderVolumeInputs = {
        warehouseScope: d.warehouseScope,
        growthPct: d.growthPct!,
        historyWindowDays: d.historyWindowDays!,
        forecastPeriodDays: d.forecastPeriodDays!,
        pickers: d.pickers,
        shiftHoursPerDay: d.shiftHoursPerDay,
        productivePct: d.productivePct!,
        pickRatePerHour: d.pickRatePerHour,
        thresholds: d.thresholds,
      };
      return simulateOrderVolume(state.orders, state.lots, state.products, inputs);
    },
  });

  function handleExport() {
    if (!snapshot || isDirty) return;
    const r = snapshot.result;
    const i = snapshot.inputs;
    const whName =
      i.warehouseScope === "ALL"
        ? "All warehouses"
        : state.warehouses.find((w) => w.id === i.warehouseScope)?.name || i.warehouseScope;

    const rows = [
      ["Module", "C. Order Volume Simulation"],
      ["Warehouse", whName],
      ["Run Date/Time", snapshot.ranAt],
      ["Inputs", `Growth=${i.growthPct}%, History=${i.historyWindowDays}d, Forecast=${i.forecastPeriodDays}d, Pickers=${i.pickers ?? "No data"}, Shift=${i.shiftHoursPerDay ?? "No data"}h, Prod=${i.productivePct}%, Rate=${i.pickRatePerHour ?? "No data"}/h`],
      ["Thresholds", `Overload>${i.thresholds.overload}%, Warning>=${i.thresholds.warning}%`],
      ["Recommendation", `${r.recommendation.band}: ${r.recommendation.title} — ${r.recommendation.reason}`],
      [],
      ["Metric", "Current", "Simulated", "Unit"],
      ["Orders/day", r.validOrdersCount === 0 ? "No data" : r.baseOrdersPerDay.toFixed(1), r.validOrdersCount === 0 ? "No data" : r.simulatedOrdersPerDay.toFixed(1), "orders/day"],
      ["Demand", r.baseDemandLinesPerDay.toFixed(1), r.demandLinesPerDay.toFixed(1), "lines/day"],
      ["Capacity", r.capacityLinesPerDay.toFixed(1), r.capacityLinesPerDay.toFixed(1), "lines/day"],
      [
        "Load %",
        r.baseLoadPct === null ? "No data" : r.baseLoadPct.toFixed(1),
        r.band === "No capacity" ? "No capacity" : r.loadPct === null ? "No data" : r.loadPct.toFixed(1),
        "%",
      ],
      ["Backlog", r.validOrdersCount === 0 ? "No data" : r.baseBacklogLinesPerDay.toFixed(1), r.validOrdersCount === 0 ? "No data" : r.backlogLinesPerDay.toFixed(1), "lines/day"],
      ["Pickers Needed", "—", r.pickersNeeded === null ? "No data" : String(r.pickersNeeded), "pickers"],
    ];
    const csv = rows.map((row) => row.map((c) => `"${c.replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "order-volume-simulation.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  const result = snapshot?.result ?? null;
  const maxDemandCap = result ? Math.max(1, result.demandLinesPerDay, result.capacityLinesPerDay) : 1;
  const maxBacklog = result ? Math.max(1, result.baseBacklogLinesPerDay, result.backlogLinesPerDay) : 1;

  const recClass =
    result?.band === "Overload" || result?.band === "No capacity"
      ? styles.recBlock
      : result?.band === "Warning"
      ? styles.recWarning
      : styles.recHealthy;

  return (
    <div className={styles.container}>
      <SimulatorHeader
        title="Order Volume Simulation"
        description="Compare order demand, picking capacity, backlog and product shortages."
        activeModule={activeModule}
        onModuleChange={onModuleChange}
        modules={modules}
        selectedWarehouse={draft.warehouseScope}
        onWarehouseChange={(wh) => setDraft({ ...draft, warehouseScope: wh })}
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

      {/* ── Inputs Strip ── */}
      <section
        className={styles.inputsBar}
        aria-label="Order volume inputs"
      >
        <div className={styles.inputGroup}>
          <label>
            Growth (%) <span className={styles.inputBadge}>Manual</span>
          </label>
          <input
            type="number"
            value={draft.growthPct ?? ""}
            onChange={(e) =>
              setDraft({ ...draft, growthPct: e.target.value === "" ? null : Number(e.target.value) })
            }
          />
          {errors.growthPct && <span className={styles.fieldError}>{errors.growthPct}</span>}
        </div>

        <div className={styles.inputGroup}>
          <label>
            History (days) <span className={`${styles.inputBadge} ${styles.inputBadgeAuto}`}>Calendar</span>
          </label>
          <input
            type="number"
            min={1}
            value={draft.historyWindowDays ?? ""}
            onChange={(e) =>
              setDraft({
                ...draft,
                historyWindowDays: e.target.value === "" ? null : Number(e.target.value),
              })
            }
          />
          {errors.historyWindowDays && <span className={styles.fieldError}>{errors.historyWindowDays}</span>}
        </div>

        <div className={styles.inputGroup}>
          <label>
            Forecast (days) <span className={styles.inputBadge}>Manual</span>
          </label>
          <input
            type="number"
            min={1}
            value={draft.forecastPeriodDays ?? ""}
            onChange={(e) =>
              setDraft({
                ...draft,
                forecastPeriodDays: e.target.value === "" ? null : Number(e.target.value),
              })
            }
          />
          {errors.forecastPeriodDays && <span className={styles.fieldError}>{errors.forecastPeriodDays}</span>}
        </div>

        <div className={styles.inputGroup}>
          <label>
            Pickers <span className={styles.inputBadge}>Manual</span>
          </label>
          <input
            type="number"
            min={0}
            value={draft.pickers ?? ""}
            placeholder="No data"
            onChange={(e) =>
              setDraft({ ...draft, pickers: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) })
            }
          />
        </div>

        <div className={styles.inputGroup}>
          <label>
            Shift (hrs/day) <span className={styles.inputBadge}>Manual</span>
          </label>
          <input
            type="number"
            min={0}
            step="0.5"
            value={draft.shiftHoursPerDay ?? ""}
            placeholder="No data"
            onChange={(e) =>
              setDraft({
                ...draft,
                shiftHoursPerDay: e.target.value === "" ? null : Math.max(0, Number(e.target.value)),
              })
            }
          />
        </div>

        <div className={styles.inputGroup}>
          <label>
            Productive (%) <span className={styles.inputBadge}>Manual</span>
          </label>
          <input
            type="number"
            min={0}
            max={100}
            value={draft.productivePct ?? ""}
            onChange={(e) =>
              setDraft({
                ...draft,
                productivePct: e.target.value === "" ? null : Number(e.target.value),
              })
            }
          />
          {errors.productivePct && <span className={styles.fieldError}>{errors.productivePct}</span>}
        </div>

        <div className={styles.inputGroup}>
          <label>
            Rate (lines/hr) <span className={styles.inputBadge}>Manual</span>
          </label>
          <input
            type="number"
            min={0}
            value={draft.pickRatePerHour ?? ""}
            placeholder="No data"
            onChange={(e) =>
              setDraft({
                ...draft,
                pickRatePerHour: e.target.value === "" ? null : Math.max(0, Number(e.target.value)),
              })
            }
          />
        </div>
      </section>

      {showThresholds && (
        <section
          className={styles.inputsBar}
          style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}
          aria-label="Configurable load thresholds"
        >
          <div className={styles.inputGroup}>
            <label>Overload (&gt; %)</label>
            <input
              type="number"
              value={draft.thresholds.overload}
              onChange={(e) =>
                setDraft({ ...draft, thresholds: { ...draft.thresholds, overload: Number(e.target.value) } })
              }
            />
          </div>
          <div className={styles.inputGroup}>
            <label>Warning (&gt;= %)</label>
            <input
              type="number"
              value={draft.thresholds.warning}
              onChange={(e) =>
                setDraft({ ...draft, thresholds: { ...draft.thresholds, warning: Number(e.target.value) } })
              }
            />
          </div>
          {errors.thresholds && <span className={styles.fieldError}>{errors.thresholds}</span>}
        </section>
      )}

      {!snapshot && (
        <div className={styles.statusBanner}>
          Click Run Simulation to calculate order demand, picking load, and SKU shortages.
        </div>
      )}
      {snapshot && isDirty && (
        <div className={`${styles.statusBanner} ${styles.statusBannerWarn}`}>
          Inputs changed – run again to refresh results, Compare, and Export.
        </div>
      )}

      {result && (
        <div className={isDirty ? styles.dimmedResults : undefined} style={{ display: "contents" }}>
          <section className={styles.kpis} aria-label="Order volume KPIs">
            <article className={styles.kpiCard}><span className={styles.kpiIcon}><BarChart3 size={18} /></span>
              <small>Orders / day</small>
              <strong>
                {result.validOrdersCount === 0 ? "No data" : result.simulatedOrdersPerDay.toFixed(1)}
              </strong>
              <span>
                Base: {result.baseOrdersPerDay.toFixed(1)}/day ({result.validOrdersCount} valid orders)
              </span>
            </article>

            <article className={styles.kpiCard}><span className={styles.kpiIcon}><AlertTriangle size={18} /></span>
              <small>Load %</small>
              <strong style={{ color: bandColor(result.band) }}>
                {result.band === "No capacity"
                  ? "No capacity"
                  : result.loadPct === null
                  ? "No data"
                  : `${result.loadPct.toFixed(1)}%`}
              </strong>
              <span>
                {result.band} · {result.demandLinesPerDay.toFixed(1)} / {result.capacityLinesPerDay.toFixed(1)} lines/day
              </span>
            </article>

            <article className={styles.kpiCard}><span className={styles.kpiIcon}><PackageX size={18} /></span>
              <small>Backlog Lines / day</small>
              <strong>
                {result.validOrdersCount === 0 ? "No data" : result.backlogLinesPerDay.toFixed(1)}
              </strong>
              <span>Base backlog: {result.baseBacklogLinesPerDay.toFixed(1)} lines/day</span>
            </article>

            <article className={styles.kpiCard}><span className={styles.kpiIcon}><CheckCircle2 size={18} /></span>
              <small>Pickers Needed</small>
              <strong>{result.pickersNeeded === null ? "No data" : result.pickersNeeded}</strong>
              <span>
                Current: {snapshot!.inputs.pickers === null ? "No data" : `${snapshot!.inputs.pickers} pickers`} ({result.hoursPerPicker.toFixed(1)} prod hrs/day)
              </span>
            </article>
          </section>

          <div className={styles.body}>
            <section className={styles.panel}>
              <div className={styles.panelHead}>
                <h3>
                  <BarChart3 size={14} /> Demand vs Capacity &amp; Backlog
                </h3>
                <span>Lines / day (Calendar window: {snapshot!.inputs.historyWindowDays}d)</span>
              </div>

              <div className={styles.barCompare} style={{ marginTop: "4px" }}>
                <div className={styles.barRow}>
                  <div className={styles.barLabel}>
                    <span>Simulated Demand</span>
                    <span>{result.demandLinesPerDay.toFixed(1)} lines/day</span>
                  </div>
                  <div className={styles.barTrack}>
                    <div
                      className={styles.barFill}
                      style={{
                        width: `${(result.demandLinesPerDay / maxDemandCap) * 100}%`,
                        background: bandColor(result.band),
                      }}
                    />
                  </div>
                </div>

                <div className={styles.barRow}>
                  <div className={styles.barLabel}>
                    <span>Picking Capacity</span>
                    <span>{result.capacityLinesPerDay.toFixed(1)} lines/day</span>
                  </div>
                  <div className={styles.barTrack}>
                    <div
                      className={styles.barFill}
                      style={{
                        width: `${(result.capacityLinesPerDay / maxDemandCap) * 100}%`,
                        background: "var(--dp-primary)",
                      }}
                    />
                  </div>
                </div>
              </div>

              <div className={styles.panelHead} style={{ marginTop: "10px" }}>
                <h3>Current vs Simulated Backlog</h3>
                <span>Lines / day</span>
              </div>

              <div className={styles.barCompare}>
                <div className={styles.barRow}>
                  <div className={styles.barLabel}>
                    <span>Current Backlog</span>
                    <span>{result.baseBacklogLinesPerDay.toFixed(1)} lines/day</span>
                  </div>
                  <div className={styles.barTrack}>
                    <div
                      className={styles.barFill}
                      style={{
                        width: `${(result.baseBacklogLinesPerDay / maxBacklog) * 100}%`,
                        background: "var(--dp-navy)",
                      }}
                    />
                  </div>
                </div>

                <div className={styles.barRow}>
                  <div className={styles.barLabel}>
                    <span>Simulated Backlog</span>
                    <span>{result.backlogLinesPerDay.toFixed(1)} lines/day</span>
                  </div>
                  <div className={styles.barTrack}>
                    <div
                      className={styles.barFill}
                      style={{
                        width: `${(result.backlogLinesPerDay / maxBacklog) * 100}%`,
                        background: result.backlogLinesPerDay > 0 ? "var(--dp-red)" : "var(--dp-green)",
                      }}
                    />
                  </div>
                </div>
              </div>

              {compareMode && (
                <div className={styles.compareGrid} style={{ marginTop: "10px" }}>
                  <div className={styles.compareCol}>
                    <h4>Current</h4>
                    <span>Orders/day: {result.baseOrdersPerDay.toFixed(1)}</span>
                    <span>Demand: {result.baseDemandLinesPerDay.toFixed(1)} lines/day</span>
                    <span>Load: {result.baseLoadPct === null ? "No data" : `${result.baseLoadPct.toFixed(1)}%`}</span>
                  </div>
                  <div className={styles.compareCol}>
                    <h4>Simulated</h4>
                    <span>Orders/day: {result.simulatedOrdersPerDay.toFixed(1)}</span>
                    <span>Demand: {result.demandLinesPerDay.toFixed(1)} lines/day</span>
                    <span>Load: {result.loadPct === null ? "No data" : `${result.loadPct.toFixed(1)}%`}</span>
                  </div>
                </div>
              )}
            </section>

            <aside className={styles.sideCol}>
              <section className={styles.panel}>
                <div className={styles.panelHead}>
                  <h3>
                    <PackageX size={14} /> Top 5 Shortage SKUs ({snapshot!.inputs.forecastPeriodDays}d Forecast)
                  </h3>
                  <span>{result.totalShortageSkus} total</span>
                </div>

                {result.topShortageSkus.length > 0 ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                    {result.topShortageSkus.map((sku) => (
                      <div
                        key={sku.productId}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          padding: "5px 8px",
                          background: "color-mix(in srgb, var(--dp-red) 7%, var(--dp-card))",
                          border: "1px solid color-mix(in srgb, var(--dp-red) 35%, var(--dp-card))",
                          borderRadius: "6px",
                          fontSize: "10.5px",
                        }}
                      >
                        <div>
                          <strong style={{ color: "var(--dp-red)" }}>{sku.productName}</strong>
                          <div style={{ fontSize: "9.5px", color: "var(--dp-muted)" }}>
                            Demand: {Math.ceil(sku.forecastDemandUnits)} u · Usable: {fmt.format(sku.usableStockUnits)} u
                          </div>
                        </div>
                        <strong style={{ color: "var(--dp-red)" }}>-{Math.ceil(sku.shortageUnits)} u</strong>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{ fontSize: "10.5px", color: "var(--dp-muted)", margin: "4px 0" }}>
                    No SKU stock shortages projected for the {snapshot!.inputs.forecastPeriodDays}-day forecast.
                  </p>
                )}
              </section>

              <div className={`${styles.recCard} ${recClass}`}>
                <div className={styles.recTitle}>
                  {result.band === "OK" ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                  <span>
                    Recommendation ({result.band}): {result.recommendation.title}
                  </span>
                </div>
                <p className={styles.recReason}>{result.recommendation.reason}</p>
              </div>
            </aside>
          </div>
        </div>
      )}
    </div>
  );
}
