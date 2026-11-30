import { NextRequest, NextResponse } from "next/server";
import { buildLayoutSimulation } from "@/lib/layout-simulation";
import { load } from "@/lib/store";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function activeUser(request: NextRequest, state: ReturnType<typeof load>) {
  return state.users.find((user) => user.id === request.cookies.get("wms-actor")?.value && user.active)
    || state.users.find((user) => user.active && user.role === "Admin")
    || state.users.find((user) => user.active);
}

export async function GET(request: NextRequest) {
  try {
    const state = load();
    if (!activeUser(request, state)) throw Error("No active user configured");
    const params = request.nextUrl.searchParams;
    const warehouseId = params.get("warehouse") || "";
    const selectedScope = params.get("scope") || "ALL";
    const warehouse = state.warehouses.find((item) => item.id === warehouseId);
    if (!warehouse) return NextResponse.json({ error: "Choose a valid warehouse" }, { status: 400 });
    if (selectedScope !== "ALL" && selectedScope !== warehouseId) return NextResponse.json({ error: "The selected warehouse is outside the active scope" }, { status: 403 });
    const rangeValue = Number(params.get("days"));
    if (![30, 60, 90].includes(rangeValue)) return NextResponse.json({ error: "Date range must be 30, 60, or 90 days" }, { status: 400 });
    const fastMovingPercent = Number(params.get("fastPercent"));
    if (!Number.isFinite(fastMovingPercent) || fastMovingPercent < 0 || fastMovingPercent > 100) return NextResponse.json({ error: "Fast-moving share must be between 0 and 100 percent" }, { status: 400 });
    const maxSlots = state.locations.filter((location) => location.warehouse === warehouseId).length;
    const slotsToReplan = Number(params.get("slots"));
    if (!Number.isInteger(slotsToReplan) || slotsToReplan < 0 || slotsToReplan > maxSlots) return NextResponse.json({ error: `Slots to re-plan must be between 0 and ${maxSlots}` }, { status: 400 });
    const simulation = buildLayoutSimulation({ state, warehouseId, dateRangeDays: rangeValue as 30 | 60 | 90, slotsToReplan, fastMovingPercent });
    return NextResponse.json({ simulation, updatedAt: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to run layout simulation" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
