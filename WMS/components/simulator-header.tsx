"use client";

import { Calculator, Columns2, Download, Play, Redo2, RotateCcw, Undo2 } from "lucide-react";
import type { ReactNode } from "react";
import enterprise from "./simulator-header-enterprise.module.css";

export type ModuleOption = { id: string; title: string };

type SimulatorHeaderProps = {
  activeModule: string;
  onModuleChange?: (mod: string) => void;
  modules: ModuleOption[];
  selectedWarehouse: string;
  onWarehouseChange: (wh: string) => void;
  warehouses: { id: string; name: string }[];
  onRun: () => void;
  onReset: () => void;
  compareMode: boolean;
  onToggleCompare: () => void;
  canCompareOrExport: boolean;
  onExport: () => void;
  showThresholds?: boolean;
  onToggleThresholds?: () => void;
  title?: string;
  description?: string;
  headerExtras?: ReactNode;
  primaryActionLabel?: string;
  showCompare?: boolean;
  allowAllWarehouses?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
};

export function SimulatorHeader({
  activeModule,
  onModuleChange,
  modules,
  selectedWarehouse,
  onWarehouseChange,
  warehouses,
  onRun,
  onReset,
  compareMode,
  onToggleCompare,
  canCompareOrExport,
  onExport,
  showThresholds,
  onToggleThresholds,
  title = "Decision Simulator",
  description = "Model warehouse scenarios before changing live operations.",
  headerExtras,
  primaryActionLabel = "Run simulation",
  showCompare = true,
  allowAllWarehouses = true,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}: SimulatorHeaderProps) {
  return (
    <header className={enterprise.header}>
      <div className={enterprise.headingBlock}>
        <div className={enterprise.headingCopy}>
          <span className={enterprise.eyebrow}><Calculator size={14} /> DECISION SUPPORT</span>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        <div className={enterprise.selectors}>
          <label className={enterprise.moduleSelect}>
            <span>Module</span>
            <select value={activeModule} onChange={(e) => onModuleChange?.(e.target.value)} aria-label="Simulation module">
              {modules.map((module) => <option key={module.id} value={module.id}>{module.title}</option>)}
            </select>
          </label>
          <label className={enterprise.warehouseSelect}>
            <span>Warehouse</span>
            <select value={selectedWarehouse} onChange={(e) => onWarehouseChange(e.target.value)} aria-label="Warehouse">
              {allowAllWarehouses && <option value="ALL">All warehouses</option>}
              {warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}
            </select>
          </label>
        </div>
      </div>
      <div className={enterprise.actions}>
        <button type="button" className={enterprise.primaryButton} onClick={onRun}><Play size={14} /> {primaryActionLabel}</button>
        {headerExtras}
        {onUndo && <button type="button" className={enterprise.secondaryButton} onClick={onUndo} disabled={!canUndo}><Undo2 size={14} /> Undo</button>}
        {onRedo && <button type="button" className={enterprise.secondaryButton} onClick={onRedo} disabled={!canRedo}><Redo2 size={14} /> Redo</button>}
        <button type="button" className={enterprise.secondaryButton} onClick={onReset}><RotateCcw size={14} /> Reset</button>
        {showCompare && <button type="button" className={`${enterprise.secondaryButton} ${compareMode ? enterprise.activeButton : ""}`} onClick={onToggleCompare} disabled={!canCompareOrExport} title={!canCompareOrExport ? "Run Simulation first" : "Compare Current vs Simulated"}><Columns2 size={14} /> Compare</button>}
        {onToggleThresholds && <button type="button" className={`${enterprise.secondaryButton} ${showThresholds ? enterprise.activeButton : ""}`} onClick={onToggleThresholds} aria-pressed={showThresholds}>Thresholds</button>}
        <button type="button" className={enterprise.secondaryButton} onClick={onExport} disabled={!canCompareOrExport} title={!canCompareOrExport ? "Run Simulation first" : "Export last run as CSV"}><Download size={14} /> Export</button>
      </div>
    </header>
  );
}
