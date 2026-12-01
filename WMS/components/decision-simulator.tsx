"use client";

import { useState } from "react";
import type { State } from "@/lib/wms";
import LayoutPlacementSimulator from "./layout-placement-simulator";
import CapacitySimulator from "./capacity-simulator";
import OrderVolumeSimulator from "./order-volume-simulator";
import InventoryExpirySimulator from "./inventory-expiry-simulator";
import ShippingCapacitySimulator from "./shipping-capacity-simulator";

type SimulationState = Pick<State, "products" | "warehouses" | "locations" | "lots" | "orders" | "receipts" | "purchaseOrders" | "suppliers" | "rackGrids" | "layoutBlocks" | "layoutSections">;
type ModuleId = "layout" | "capacity" | "orders" | "inventory" | "shipping";
type ModuleOption = { id: ModuleId; title: string };

const modules: ModuleOption[] = [
  { id: "capacity", title: "A. Warehouse Capacity Planning" },
  { id: "orders", title: "B. Order Volume Simulation" },
  { id: "inventory", title: "C. Inventory & Expiry Management" },
  { id: "shipping", title: "D. Shipping & Vehicle Capacity Simulation" },
  { id: "layout", title: "E. Warehouse Layout & Product Placement" },
];

export default function DecisionSimulator({ state, warehouseScope }: {
  state: SimulationState;
  warehouseScope: string;
}) {
  const [active, setActive] = useState<ModuleId>("capacity");
  const props = {
    state,
    warehouseScope,
    activeModule: active,
    onModuleChange: (module: string) => setActive(module as ModuleId),
    modules,
  };

  return <section className="decision-simulator" aria-label="Decision Simulator">
    {active === "layout" ? <LayoutPlacementSimulator {...props} />
      : active === "capacity" ? <CapacitySimulator {...props} />
      : active === "orders" ? <OrderVolumeSimulator {...props} />
      : active === "inventory" ? <InventoryExpirySimulator {...props} />
      : <ShippingCapacitySimulator {...props} />}
  </section>;
}
