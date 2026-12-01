"use client";

import { useMemo } from "react";
import { AlertTriangle, BarChart3, CheckCircle2, Clock } from "lucide-react";
import type { State } from "@/lib/wms";
import {
  simulateInventoryExpiry,
  type InventoryExpiryInputs,
  type InventoryExpiryResult,
} from "@/lib/inventory-expiry-simulation";
import { useSimulationRunner } from "@/lib/use-simulation-runner";
import { SimulatorHeader, type ModuleOption } from "./simulator-header";
import styles from "./decision-simulator-enterprise.module.css";

const fmt = new Intl.NumberFormat("en-IN");

type InventoryDraft = {
  warehouseScope: string;
  skuFilter: string;
  categoryFilter: string;
  batchFilter: string;
  historyWindowDays: number | null;
  expiryWindowDays: number | null;
  leadTimeDays: number | null;
  safetyStock: number | null;
  discountUpliftPct: number | null;
  dailyDemandOverride: number | null;
};

export default function InventoryExpirySimulator({
  state,
  warehouseScope,
  activeModule = "inventory",
  onModuleChange,
  modules = [],
}: {
  state: Pick<State, "products" | "warehouses" | "lots" | "orders" | "purchaseOrders">;
  warehouseScope: string;
  activeModule?: string;
  onModuleChange?: (mod: string) => void;
  modules?: ModuleOption[];
}) {
  const defaultWh = warehouseScope !== "ALL" ? warehouseScope : state.warehouses[0]?.id || "ALL";

  const makeDefaults = (wh: string): InventoryDraft => ({
    warehouseScope: wh,
    skuFilter: "ALL",
    categoryFilter: "ALL",
    batchFilter: "ALL",
    historyWindowDays: 30,
    expiryWindowDays: 30,
    leadTimeDays: 7,
    safetyStock: 10,
    discountUpliftPct: 0,
    dailyDemandOverride: null,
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
  } = useSimulationRunner<InventoryDraft, InventoryExpiryResult>({
    initialInputs: makeDefaults(defaultWh),
    validate: (d) => {
      const errs: Record<string, string> = {};
      if (d.historyWindowDays === null || d.historyWindowDays < 1) errs.historyWindowDays = "Min 1 day";
      if (d.expiryWindowDays === null || d.expiryWindowDays < 1) errs.expiryWindowDays = "Min 1 day";
      if (d.discountUpliftPct === null || d.discountUpliftPct < 0) errs.discountUpliftPct = ">= 0%";
      return errs;
    },
    compute: (d) => {
      const inputs: InventoryExpiryInputs = {
        warehouseScope: d.warehouseScope,
        skuFilter: d.skuFilter,
        categoryFilter: d.categoryFilter,
        batchFilter: d.batchFilter,
        historyWindowDays: d.historyWindowDays!,
        expiryWindowDays: d.expiryWindowDays!,
        leadTimeDays: d.leadTimeDays,
        safetyStock: d.safetyStock,
        discountUpliftPct: d.discountUpliftPct!,
        dailyDemandOverride: d.dailyDemandOverride,
      };
      return simulateInventoryExpiry(
        state.products,
        state.lots,
        state.orders,
        state.purchaseOrders || [],
        inputs
      );
    },
  });

  const categories = useMemo(
    () => ["ALL", ...Array.from(new Set(state.products.map((p) => p.category))).sort()],
    [state.products]
  );

  const batches = useMemo(
    () => ["ALL", ...Array.from(new Set(state.lots.map((l) => l.batch).filter(Boolean))).sort()],
    [state.lots]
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
      ["Module", "D. Inventory & Expiry Management"],
      ["Warehouse", whName],
      ["Run Date/Time", snapshot.ranAt],
      ["Inputs", `SKU=${i.skuFilter}, Category=${i.categoryFilter}, Batch=${i.batchFilter}, History=${i.historyWindowDays}d, Expiry=${i.expiryWindowDays}d, Lead=${i.leadTimeDays ?? "No data"}d, Safety=${i.safetyStock ?? "No data"}u, Discount=+${i.discountUpliftPct}%, DemandOverride=${i.dailyDemandOverride ?? "Auto"}`],
      ["Recommendation", `${r.recommendation.title} — ${r.recommendation.reason}`],
      [],
      ["SKU", "Usable Stock", "Expiring Qty", "At-Risk Qty", "At-Risk Value (Selling Price)", "Reorder Point", "Needs Reorder"],
      ...r.skuSummaries.map((s) => [
        s.productName,
        String(s.usableStock),
        String(s.expiringQty),
        String(Math.round(s.atRiskQty)),
        s.atRiskValue === null ? "No data" : s.atRiskValue.toFixed(2),
        s.reorderPoint === null ? "No data" : s.reorderPoint.toFixed(1),
        s.needsReorder === null ? "No data" : s.needsReorder ? "Yes" : "No",
      ]),
    ];
    const csv = rows.map((row) => row.map((c) => `"${c.replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "inventory-expiry-simulation.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  const result = snapshot?.result ?? null;
  const maxBucket = result
    ? Math.max(
        1,
        result.ageingBuckets.expired,
        result.ageingBuckets.d0to7,
        result.ageingBuckets.d8to30,
        result.ageingBuckets.d31to90,
        result.ageingBuckets.d90plus
      )
    : 1;

  const recClass =
    result?.recommendation.tone === "danger"
      ? styles.recBlock
      : result?.recommendation.tone === "warning"
      ? styles.recWarning
      : styles.recHealthy;

  return (
    <div className={styles.container}>
      <SimulatorHeader
        title="Inventory & Expiry Management"
        description="Review expiry risk, ageing stock and replenishment needs."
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
        aria-label="Inventory expiry inputs"
      >
        <div className={styles.inputGroup}>
          <label>SKU</label>
          <select value={draft.skuFilter} onChange={(e) => setDraft({ ...draft, skuFilter: e.target.value })}>
            <option value="ALL">All SKUs</option>
            {state.products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.inputGroup}>
          <label>Category</label>
          <select
            value={draft.categoryFilter}
            onChange={(e) => setDraft({ ...draft, categoryFilter: e.target.value })}
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {c === "ALL" ? "All" : c}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.inputGroup}>
          <label>Batch</label>
          <select value={draft.batchFilter} onChange={(e) => setDraft({ ...draft, batchFilter: e.target.value })}>
            {batches.map((b) => (
              <option key={b} value={b}>
                {b === "ALL" ? "All" : b}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.inputGroup}>
          <label>History (d)</label>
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
          <label>Expiry (d)</label>
          <input
            type="number"
            min={1}
            value={draft.expiryWindowDays ?? ""}
            onChange={(e) =>
              setDraft({
                ...draft,
                expiryWindowDays: e.target.value === "" ? null : Number(e.target.value),
              })
            }
          />
          {errors.expiryWindowDays && <span className={styles.fieldError}>{errors.expiryWindowDays}</span>}
        </div>

        <div className={styles.inputGroup}>
          <label>Lead (d)</label>
          <input
            type="number"
            min={0}
            value={draft.leadTimeDays ?? ""}
            placeholder="No data"
            onChange={(e) =>
              setDraft({
                ...draft,
                leadTimeDays: e.target.value === "" ? null : Math.max(0, Number(e.target.value)),
              })
            }
          />
        </div>

        <div className={styles.inputGroup}>
          <label>Safety (u)</label>
          <input
            type="number"
            min={0}
            value={draft.safetyStock ?? ""}
            placeholder="No data"
            onChange={(e) =>
              setDraft({
                ...draft,
                safetyStock: e.target.value === "" ? null : Math.max(0, Number(e.target.value)),
              })
            }
          />
        </div>

        <div className={styles.inputGroup}>
          <label>Discount +%</label>
          <input
            type="number"
            min={0}
            value={draft.discountUpliftPct ?? ""}
            onChange={(e) =>
              setDraft({
                ...draft,
                discountUpliftPct: e.target.value === "" ? null : Number(e.target.value),
              })
            }
          />
          {errors.discountUpliftPct && <span className={styles.fieldError}>{errors.discountUpliftPct}</span>}
        </div>

        <div className={styles.inputGroup}>
          <label>Demand/d</label>
          <input
            type="number"
            min={0}
            value={draft.dailyDemandOverride ?? ""}
            placeholder="Auto"
            onChange={(e) =>
              setDraft({
                ...draft,
                dailyDemandOverride: e.target.value === "" ? null : Math.max(0, Number(e.target.value)),
              })
            }
          />
        </div>
      </section>

      {!snapshot && (
        <div className={styles.statusBanner}>
          Click Run Simulation to calculate FEFO expiry risk, stock cover, and reorder points.
        </div>
      )}
      {snapshot && isDirty && (
        <div className={`${styles.statusBanner} ${styles.statusBannerWarn}`}>
          Inputs changed – run again to refresh results, Compare, and Export.
        </div>
      )}

      {result && (
        <div className={isDirty ? styles.dimmedResults : undefined} style={{ display: "contents" }}>
          {result.overduePoCount > 0 && (
            <div className={styles.blockedNote}>
              <strong>Overdue POs ({result.overduePoCount}):</strong> {fmt.format(result.overduePoQty)} units past expected date (excluded from on-order stock).
            </div>
          )}

          <section className={styles.kpis} aria-label="Inventory & Expiry KPIs">
            <article className={styles.kpiCard}><span className={styles.kpiIcon}><Clock size={18} /></span>
              <small>Expiring Qty ({snapshot!.inputs.expiryWindowDays}d)</small>
              <strong>{fmt.format(result.totalExpiringQty)} units</strong>
              <span>
                Expired: {fmt.format(result.totalExpiredQty)} u · Unverified: {fmt.format(result.totalUnverifiedQty)} u
              </span>
            </article>

            <article className={styles.kpiCard}><span className={styles.kpiIcon}><AlertTriangle size={18} /></span>
              <small>At-Risk Value (Selling Price)</small>
              <strong>
                {result.totalAtRiskValue === null
                  ? "No data"
                  : `₹${fmt.format(Math.round(result.totalAtRiskValue))}`}
              </strong>
              <span>At-risk FEFO qty: {Math.round(result.totalAtRiskQty)} units</span>
            </article>

            <article className={styles.kpiCard}><span className={styles.kpiIcon}><BarChart3 size={18} /></span>
              <small>Avg Stock Cover Days</small>
              <strong>
                {result.avgStockCoverDays === null ? "No data" : `${result.avgStockCoverDays.toFixed(1)} days`}
              </strong>
              <span>Expires today = 0d (usable today)</span>
            </article>

            <article className={styles.kpiCard}><span className={styles.kpiIcon}><CheckCircle2 size={18} /></span>
              <small>Reorder SKUs</small>
              <strong>{result.reorderSkusCount === null ? "No data" : result.reorderSkusCount}</strong>
              <span>Usable + open PO &le; reorder point</span>
            </article>
          </section>

          <div className={styles.body}>
            <section className={styles.panel}>
              <div className={styles.panelHead}>
                <h3>
                  <Clock size={14} /> Ageing Buckets &amp; Expiry Timeline
                </h3>
                <span>Units by days to expiry</span>
              </div>

              <div className={styles.barCompare}>
                {[
                  { label: "Expired (< 0d)", val: result.ageingBuckets.expired, color: "var(--dp-red)" },
                  { label: "0–7 days", val: result.ageingBuckets.d0to7, color: "var(--dp-amber)" },
                  { label: "8–30 days", val: result.ageingBuckets.d8to30, color: "var(--dp-amber)" },
                  { label: "31–90 days", val: result.ageingBuckets.d31to90, color: "var(--dp-primary)" },
                  { label: "90+ days", val: result.ageingBuckets.d90plus, color: "var(--dp-green)" },
                ].map((b) => (
                  <div className={styles.barRow} key={b.label}>
                    <div className={styles.barLabel}>
                      <span>{b.label}</span>
                      <span>{fmt.format(b.val)} units</span>
                    </div>
                    <div className={styles.barTrack}>
                      <div
                        className={styles.barFill}
                        style={{ width: `${(b.val / maxBucket) * 100}%`, background: b.color }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className={styles.panelHead} style={{ marginTop: "8px" }}>
                <h3>Expiry Timeline (Units)</h3>
                <span>Today &rarr; 90+d</span>
              </div>
              <div className={styles.trendGrid}>
                {[
                  { label: "Exp", val: result.ageingBuckets.expired, color: "var(--dp-red)" },
                  { label: "0–7d", val: result.ageingBuckets.d0to7, color: "var(--dp-amber)" },
                  { label: "8–30d", val: result.ageingBuckets.d8to30, color: "var(--dp-amber)" },
                  { label: "31–90d", val: result.ageingBuckets.d31to90, color: "var(--dp-primary)" },
                  { label: "90+d", val: result.ageingBuckets.d90plus, color: "var(--dp-green)" },
                  { label: "Unv", val: result.ageingBuckets.unverified, color: "var(--dp-muted)" },
                ].map((t) => (
                  <div className={styles.trendCol} key={t.label}>
                    <span className={styles.trendPct}>{fmt.format(t.val)}</span>
                    <div
                      className={styles.trendBar}
                      style={{
                        height: `${Math.max(4, (t.val / maxBucket) * 100)}%`,
                        background: t.color,
                      }}
                    />
                    <span className={styles.trendDay}>{t.label}</span>
                  </div>
                ))}
              </div>

              {compareMode && (
                <div className={styles.compareGrid} style={{ marginTop: "8px" }}>
                  <div className={styles.compareCol}>
                    <h4>Baseline (0% Discount)</h4>
                    <span>Expiring: {fmt.format(result.totalExpiringQty)} u</span>
                    <span>Expired: {fmt.format(result.totalExpiredQty)} u</span>
                  </div>
                  <div className={styles.compareCol}>
                    <h4>Simulated (+{snapshot!.inputs.discountUpliftPct}% Uplift)</h4>
                    <span>At-Risk Qty: {Math.round(result.totalAtRiskQty)} u</span>
                    <span>
                      At-Risk Value:{" "}
                      {result.totalAtRiskValue === null
                        ? "No data"
                        : `₹${fmt.format(Math.round(result.totalAtRiskValue))}`}
                    </span>
                  </div>
                </div>
              )}
            </section>

            <aside className={styles.sideCol}>
              <section className={styles.panel}>
                <div className={styles.panelHead}>
                  <h3>
                    <BarChart3 size={14} /> Stock vs Reorder Point
                  </h3>
                  <span>{result.skuSummaries.length} SKUs</span>
                </div>

                {result.skuSummaries.length > 0 ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
                    {result.skuSummaries.slice(0, 6).map((s) => (
                      <div
                        key={s.productId}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          padding: "5px 8px",
                          background: s.needsReorder ? "color-mix(in srgb, var(--dp-amber) 8%, var(--dp-card))" : "var(--dp-background)",
                          border: `1px solid ${s.needsReorder ? "color-mix(in srgb, var(--dp-amber) 40%, var(--dp-card))" : "var(--dp-border)"}`,
                          borderRadius: "6px",
                          fontSize: "10.5px",
                        }}
                      >
                        <div>
                          <strong>{s.productName}</strong>
                          <div style={{ fontSize: "9.5px", color: "var(--dp-muted)" }}>
                            Usable: {fmt.format(s.usableStock)} u · PO: {fmt.format(s.openPoQty)} u
                          </div>
                        </div>
                        <div style={{ textAlign: "right" }}>
                          <strong style={{ color: s.needsReorder ? "var(--dp-amber)" : "var(--dp-green)" }}>
                            {s.reorderPoint === null
                              ? "No data"
                              : s.needsReorder
                              ? `Reorder (ROP ${Math.round(s.reorderPoint)})`
                              : `OK (ROP ${Math.round(s.reorderPoint)})`}
                          </strong>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{ fontSize: "10.5px", color: "var(--dp-muted)" }}>
                    No matching SKUs in selected scope.
                  </p>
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
