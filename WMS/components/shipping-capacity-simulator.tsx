"use client";

import { useMemo } from "react";
import { AlertTriangle, BarChart3, CheckCircle2, Truck } from "lucide-react";
import type { State } from "@/lib/wms";
import {
  simulateShippingCapacity,
  type ShippingInputs,
  type ShippingSimulationResult,
} from "@/lib/shipping-capacity-simulation";
import { useSimulationRunner } from "@/lib/use-simulation-runner";
import { SimulatorHeader, type ModuleOption } from "./simulator-header";
import styles from "./decision-simulator-enterprise.module.css";

const fmt = new Intl.NumberFormat("en-IN");

const VEHICLE_PRESETS: Record<string, { weightKg: number; volumeM3: number }> = {
  "Mini Van": { weightKg: 1000, volumeM3: 4 },
  "Light Truck": { weightKg: 3500, volumeM3: 15 },
  "Heavy Truck": { weightKg: 10000, volumeM3: 40 },
};

type ShippingDraft = {
  warehouseScope: string;
  deliveryDateFilter: string;
  cityFilter: string;
  vehicleType: string;
  maxWeightKg: number | null;
  maxVolumeM3: number | null;
  vehiclesPerDate: number | null;
  costPerTrip: number | null;
  consolidationThresholdPct: number | null;
};

export default function ShippingCapacitySimulator({
  state,
  warehouseScope,
  activeModule = "shipping",
  onModuleChange,
  modules = [],
}: {
  state: Pick<State, "warehouses" | "orders">;
  warehouseScope: string;
  activeModule?: string;
  onModuleChange?: (mod: string) => void;
  modules?: ModuleOption[];
}) {
  const defaultWh = warehouseScope !== "ALL" ? warehouseScope : state.warehouses[0]?.id || "ALL";

  const makeDefaults = (wh: string): ShippingDraft => ({
    warehouseScope: wh,
    deliveryDateFilter: "ALL",
    cityFilter: "ALL",
    vehicleType: "Light Truck",
    maxWeightKg: 3500,
    maxVolumeM3: 15,
    vehiclesPerDate: 3,
    costPerTrip: 2500,
    consolidationThresholdPct: 60,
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
  } = useSimulationRunner<ShippingDraft, ShippingSimulationResult>({
    initialInputs: makeDefaults(defaultWh),
    validate: (d) => {
      const errs: Record<string, string> = {};
      if (d.maxWeightKg === null || d.maxWeightKg <= 0) errs.maxWeightKg = "> 0 kg";
      if (d.maxVolumeM3 === null || d.maxVolumeM3 <= 0) errs.maxVolumeM3 = "> 0 m³";
      if (d.vehiclesPerDate === null || d.vehiclesPerDate < 0) errs.vehiclesPerDate = ">= 0";
      if (d.costPerTrip === null || d.costPerTrip < 0) errs.costPerTrip = ">= 0";
      if (
        d.consolidationThresholdPct === null ||
        d.consolidationThresholdPct < 0 ||
        d.consolidationThresholdPct > 100
      ) {
        errs.consolidationThresholdPct = "0–100%";
      }
      return errs;
    },
    compute: (d) => {
      const inputs: ShippingInputs = {
        warehouseScope: d.warehouseScope,
        deliveryDateFilter: d.deliveryDateFilter,
        cityFilter: d.cityFilter,
        vehicleType: d.vehicleType,
        maxWeightKg: d.maxWeightKg!,
        maxVolumeM3: d.maxVolumeM3!,
        vehiclesPerDate: d.vehiclesPerDate!,
        costPerTrip: d.costPerTrip!,
        consolidationThresholdPct: d.consolidationThresholdPct!,
      };
      return simulateShippingCapacity(state.orders, inputs);
    },
  });

  const deliveryDates = useMemo(
    () => ["ALL", ...Array.from(new Set(state.orders.map((o) => o.delivery).filter(Boolean))).sort()],
    [state.orders]
  );
  const cities = useMemo(
    () =>
      [
        "ALL",
        ...Array.from(new Set(state.orders.map((o) => o.shippingCity || "").filter(Boolean))).sort(),
      ],
    [state.orders]
  );

  function handleExport() {
    if (!snapshot || isDirty) return;
    const r = snapshot.result;
    const i = snapshot.inputs;
    const whName =
      i.warehouseScope === "ALL"
        ? "All warehouses"
        : state.warehouses.find((w) => w.id === i.warehouseScope)?.name || i.warehouseScope;

    const rows = [
      ["Module", "E. Shipping & Vehicle Capacity"],
      ["Warehouse", whName],
      ["Run Date/Time", snapshot.ranAt],
      ["Inputs", `Date=${i.deliveryDateFilter}, City=${i.cityFilter}, Vehicle=${i.vehicleType}, MaxWeight=${i.maxWeightKg}kg, MaxVol=${i.maxVolumeM3}m3, Vehicles/Date=${i.vehiclesPerDate}, Cost/Trip=${i.costPerTrip}, Consolidate<${i.consolidationThresholdPct}%`],
      ["Recommendation", `${r.recommendation.title} — ${r.recommendation.reason}`],
      [],
      ["Vehicle #", "Date", "City", "Shipments", "Weight (kg)", "Volume (m3)", "Load %", "Assigned"],
      ...r.vehicles.map((v) => [
        String(v.vehicleIndex),
        v.deliveryDate,
        v.city,
        v.shipmentIds.join("; "),
        v.weightKg.toFixed(1),
        v.volumeM3.toFixed(3),
        v.loadPct.toFixed(1),
        v.assigned ? "Yes" : "Unassigned",
      ]),
    ];
    const csv = rows.map((row) => row.map((c) => `"${c.replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "shipping-vehicle-simulation.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  const result = snapshot?.result ?? null;
  const maxCost = result ? Math.max(1, result.totalCost || 0, result.currentBaselineCost || 0) : 1;

  const recClass =
    result?.recommendation.tone === "danger"
      ? styles.recBlock
      : result?.recommendation.tone === "warning"
      ? styles.recWarning
      : styles.recHealthy;

  return (
    <div className={styles.container}>
      <SimulatorHeader
        title="Shipping & Vehicle Capacity Simulation"
        description="Estimate vehicle fill, weight, volume and delivery cost."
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
      />

      {/* ── Inputs Strip ── */}
      <section
        className={styles.inputsBar}
        aria-label="Shipping simulation inputs"
      >
        <div className={styles.inputGroup}>
          <label>Delivery Date</label>
          <select
            value={draft.deliveryDateFilter}
            onChange={(e) => setDraft({ ...draft, deliveryDateFilter: e.target.value })}
          >
            {deliveryDates.map((d) => (
              <option key={d} value={d}>
                {d === "ALL" ? "All Dates" : d}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.inputGroup}>
          <label>City</label>
          <select value={draft.cityFilter} onChange={(e) => setDraft({ ...draft, cityFilter: e.target.value })}>
            {cities.map((c) => (
              <option key={c} value={c}>
                {c === "ALL" ? "All Cities" : c}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.inputGroup}>
          <label>Vehicle Type</label>
          <select
            value={draft.vehicleType}
            onChange={(e) => {
              const preset = VEHICLE_PRESETS[e.target.value];
              setDraft({
                ...draft,
                vehicleType: e.target.value,
                maxWeightKg: preset ? preset.weightKg : draft.maxWeightKg,
                maxVolumeM3: preset ? preset.volumeM3 : draft.maxVolumeM3,
              });
            }}
          >
            {Object.keys(VEHICLE_PRESETS).map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.inputGroup}>
          <label>
            Max Weight (kg)
            <span className={styles.inputBadge} title="Default – edit to match your fleet">
              Default
            </span>
          </label>
          <input
            type="number"
            min={1}
            value={draft.maxWeightKg ?? ""}
            onChange={(e) =>
              setDraft({ ...draft, maxWeightKg: e.target.value === "" ? null : Number(e.target.value) })
            }
          />
          {errors.maxWeightKg && <span className={styles.fieldError}>{errors.maxWeightKg}</span>}
        </div>

        <div className={styles.inputGroup}>
          <label>
            Max Vol (m³)
            <span className={styles.inputBadge} title="Default – edit to match your fleet">
              Default
            </span>
          </label>
          <input
            type="number"
            min={0.1}
            step="0.5"
            value={draft.maxVolumeM3 ?? ""}
            onChange={(e) =>
              setDraft({ ...draft, maxVolumeM3: e.target.value === "" ? null : Number(e.target.value) })
            }
          />
          {errors.maxVolumeM3 && <span className={styles.fieldError}>{errors.maxVolumeM3}</span>}
        </div>

        <div className={styles.inputGroup}>
          <label>Vehicles / Date</label>
          <input
            type="number"
            min={0}
            value={draft.vehiclesPerDate ?? ""}
            onChange={(e) =>
              setDraft({ ...draft, vehiclesPerDate: e.target.value === "" ? null : Number(e.target.value) })
            }
          />
          {errors.vehiclesPerDate && <span className={styles.fieldError}>{errors.vehiclesPerDate}</span>}
        </div>

        <div className={styles.inputGroup}>
          <label>Cost / Trip (₹)</label>
          <input
            type="number"
            min={0}
            value={draft.costPerTrip ?? ""}
            onChange={(e) =>
              setDraft({ ...draft, costPerTrip: e.target.value === "" ? null : Number(e.target.value) })
            }
          />
          {errors.costPerTrip && <span className={styles.fieldError}>{errors.costPerTrip}</span>}
        </div>

        <div className={styles.inputGroup}>
          <label>Consolidate (&lt;%)</label>
          <input
            type="number"
            min={0}
            max={100}
            value={draft.consolidationThresholdPct ?? ""}
            onChange={(e) =>
              setDraft({
                ...draft,
                consolidationThresholdPct: e.target.value === "" ? null : Number(e.target.value),
              })
            }
          />
          {errors.consolidationThresholdPct && (
            <span className={styles.fieldError}>{errors.consolidationThresholdPct}</span>
          )}
        </div>
      </section>

      {!snapshot && (
        <div className={styles.statusBanner}>
          Click Run Simulation to pack shipments, estimate vehicles, and calculate trip costs.
        </div>
      )}
      {snapshot && isDirty && (
        <div className={`${styles.statusBanner} ${styles.statusBannerWarn}`}>
          Inputs changed – run again to refresh results, Compare, and Export.
        </div>
      )}

      {result && (
        <div className={isDirty ? styles.dimmedResults : undefined} style={{ display: "contents" }}>
          {result.unverifiedCount > 0 && (
            <div className={styles.blockedNote}>
              <strong>Unverified Shipments ({result.unverifiedCount}):</strong> Missing weight (kg) or dimensions (cm) — excluded from packing.
            </div>
          )}

          <section className={styles.kpis} aria-label="Shipping KPIs">
            <article className={styles.kpiCard}><span className={styles.kpiIcon}><Truck size={18} /></span>
              <small>Avg Load %</small>
              <strong>{result.avgLoadPct === null ? "No data" : `${result.avgLoadPct.toFixed(1)}%`}</strong>
              <span>
                {result.verifiedCount} verified · {result.unfitCount} unfit
              </span>
            </article>

            <article className={styles.kpiCard}><span className={styles.kpiIcon}><BarChart3 size={18} /></span>
              <small>Vehicles Needed (Estimate)</small>
              <strong>{result.verifiedCount === 0 ? "No data" : result.vehiclesNeededEstimate}</strong>
              <span>Assigned trips: {result.assignedTrips}</span>
            </article>

            <article className={styles.kpiCard}><span className={styles.kpiIcon}><AlertTriangle size={18} /></span>
              <small>Unassigned Shipments</small>
              <strong>{result.unassignedCount}</strong>
              <span>Fit vehicle but exceed {snapshot!.inputs.vehiclesPerDate}/date</span>
            </article>

            <article className={styles.kpiCard}><span className={styles.kpiIcon}><CheckCircle2 size={18} /></span>
              <small>Total Cost (Simulated)</small>
              <strong>{result.totalCost === null ? "No data" : `₹${fmt.format(result.totalCost)}`}</strong>
              <span>
                Baseline:{" "}
                {result.currentBaselineCost === null
                  ? "No data"
                  : `₹${fmt.format(result.currentBaselineCost)}`}
              </span>
            </article>
          </section>

          <div className={styles.body}>
            <section className={styles.panel}>
              <div className={styles.panelHead}>
                <h3>
                  <Truck size={14} /> Vehicle Fill Visual
                </h3>
                <span>Weight (kg), Dimensions (cm), per order · Default – edit to match your fleet</span>
              </div>

              {result.vehicles.length > 0 ? (
                <div className={styles.barCompare}>
                  {result.vehicles.slice(0, 6).map((v) => (
                    <div className={styles.barRow} key={v.vehicleIndex}>
                      <div className={styles.barLabel}>
                        <span>
                          V{v.vehicleIndex} ({v.deliveryDate} · {v.city}) [{v.shipmentIds.length} ord]
                          {!v.assigned && " — Unassigned"}
                        </span>
                        <span>{v.loadPct.toFixed(1)}%</span>
                      </div>
                      <div className={styles.barTrack}>
                        <div
                          className={styles.barFill}
                          style={{
                            width: `${Math.min(100, v.loadPct)}%`,
                            background: !v.assigned
                              ? "var(--dp-red)"
                              : v.loadPct < snapshot!.inputs.consolidationThresholdPct!
                              ? "var(--dp-amber)"
                              : "var(--dp-green)",
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p style={{ fontSize: "10.5px", color: "var(--dp-muted)" }}>
                  No verified packed shipments to pack.
                </p>
              )}
            </section>

            <aside className={styles.sideCol}>
              <section className={styles.panel}>
                <div className={styles.panelHead}>
                  <h3>
                    <BarChart3 size={14} /> Weight vs Volume &amp; Cost
                  </h3>
                </div>

                <div className={styles.barCompare}>
                  <div className={styles.barRow}>
                    <div className={styles.barLabel}>
                      <span>Total Weight</span>
                      <span>{result.totalWeightKg.toFixed(1)} kg</span>
                    </div>
                    <div className={styles.barTrack}>
                      <div
                        className={styles.barFill}
                        style={{
                          width: `${Math.min(100, (result.totalWeightKg / Math.max(1, snapshot!.inputs.maxWeightKg! * Math.max(1, result.vehiclesNeededEstimate))) * 100)}%`,
                          background: "var(--dp-primary)",
                        }}
                      />
                    </div>
                  </div>

                  <div className={styles.barRow}>
                    <div className={styles.barLabel}>
                      <span>Total Volume</span>
                      <span>{result.totalVolumeM3.toFixed(3)} m³</span>
                    </div>
                    <div className={styles.barTrack}>
                      <div
                        className={styles.barFill}
                        style={{
                          width: `${Math.min(100, (result.totalVolumeM3 / Math.max(0.1, snapshot!.inputs.maxVolumeM3! * Math.max(1, result.vehiclesNeededEstimate))) * 100)}%`,
                          background: "var(--dp-navy)",
                        }}
                      />
                    </div>
                  </div>

                  <div className={styles.barRow}>
                    <div className={styles.barLabel}>
                      <span>Current Cost Baseline</span>
                      <span>
                        {result.currentBaselineCost === null
                          ? "No data"
                          : `₹${fmt.format(result.currentBaselineCost)}`}
                      </span>
                    </div>
                    <div className={styles.barTrack}>
                      <div
                        className={styles.barFill}
                        style={{
                          width: `${((result.currentBaselineCost || 0) / maxCost) * 100}%`,
                          background: "var(--dp-muted)",
                        }}
                      />
                    </div>
                  </div>

                  <div className={styles.barRow}>
                    <div className={styles.barLabel}>
                      <span>Simulated Cost</span>
                      <span>
                        {result.totalCost === null ? "No data" : `₹${fmt.format(result.totalCost)}`}
                      </span>
                    </div>
                    <div className={styles.barTrack}>
                      <div
                        className={styles.barFill}
                        style={{
                          width: `${((result.totalCost || 0) / maxCost) * 100}%`,
                          background: "var(--dp-green)",
                        }}
                      />
                    </div>
                  </div>
                </div>

                {compareMode && (
                  <div className={styles.compareGrid} style={{ marginTop: "6px" }}>
                    <div className={styles.compareCol}>
                      <h4>Current</h4>
                      <span>
                        Cost:{" "}
                        {result.currentBaselineCost === null
                          ? "No data"
                          : `₹${fmt.format(result.currentBaselineCost)}`}
                      </span>
                    </div>
                    <div className={styles.compareCol}>
                      <h4>Simulated</h4>
                      <span>
                        Cost: {result.totalCost === null ? "No data" : `₹${fmt.format(result.totalCost)}`}
                      </span>
                    </div>
                  </div>
                )}
              </section>

              <div className={`${styles.recCard} ${recClass}`}>
                <div className={styles.recTitle}>
                  {result.recommendation.tone === "healthy" ? (
                    <CheckCircle2 size={14} />
                  ) : (
                    <AlertTriangle size={14} />
                  )}
                  <span>Recommendation: {result.recommendation.title}</span>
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
