/**
 * layout-decision-reasoner.ts
 *
 * Provides deep reasoning, causal feedback, ergonomic scoring,
 * ROI / payback analysis, and executive decision summaries for
 * Module A (Warehouse Layout & Product Placement).
 */

import type { Location, Lot, Order, Product } from "./wms.ts";
import type { Point, ScenarioMove } from "./layout-scenario.ts";

export type VelocityClass = "A (Fast)" | "B (Medium)" | "C (Slow)";

export type MoveReasoning = {
  moveId: string;
  productName: string;
  velocityClass: VelocityClass;
  velocityTone: "positive" | "negative" | "neutral";
  velocityMessage: string;
  ergonomicsTone: "positive" | "warning" | "neutral";
  ergonomicsMessage: string;
  affinityMessage?: string;
  distanceDeltaSteps: number; // negative = saved, positive = added
};

export type PlacementScorecard = {
  currentGoldenZonePct: number;
  proposedGoldenZonePct: number;
  currentWastedPrimePct: number;
  proposedWastedPrimePct: number;
  aItemsTotal: number;
  cItemsTotal: number;
};

export type RelocationROI = {
  totalMoves: number;
  totalUnitsMoved: number;
  estimatedLaborMinutes: number;
  dailyPickMinutesSaved: number;
  paybackDays: number | null;
  paybackText: string;
};

export type AisleCongestion = {
  rackId: string;
  zone: string;
  pickSharePct: number;
  isCongested: boolean;
  warning?: string;
};

export type ScenarioVerdict = "Strongly Recommended" | "Favorable with Trade-offs" | "Marginal Benefit" | "Counterproductive";

export type ScenarioDecisionSummary = {
  verdict: ScenarioVerdict;
  verdictTone: "positive" | "warning" | "danger";
  verdictExplanation: string;
  topGains: string[];
  risksAndTradeoffs: string[];
  scorecard: PlacementScorecard;
  roi: RelocationROI;
  congestion: AisleCongestion[];
};

// ─── Velocity Classification (ABC Analysis) ──────────────────────────────────
export function classifyProductVelocity(
  products: Product[],
  pickCountsByProduct: Record<string, number>
): Record<string, VelocityClass> {
  const sorted = [...products].sort(
    (a, b) => (pickCountsByProduct[b.id] || 0) - (pickCountsByProduct[a.id] || 0)
  );

  const total = sorted.length;
  const aCutoff = Math.max(1, Math.ceil(total * 0.25)); // Top 25% = A
  const bCutoff = Math.max(aCutoff + 1, Math.ceil(total * 0.65)); // Next 40% = B

  const result: Record<string, VelocityClass> = {};
  sorted.forEach((p, idx) => {
    if (idx < aCutoff) result[p.id] = "A (Fast)";
    else if (idx < bCutoff) result[p.id] = "B (Medium)";
    else result[p.id] = "C (Slow)";
  });
  return result;
}

// ─── Golden Zone / Prime Location Check ───────────────────────────────────────
export function isPrimeLocation(
  loc: Location,
  positions: Record<string, Point>,
  dispatchPointId?: string
): boolean {
  if (loc.blocked || loc.zone === "QUARANTINE") return false;
  
  // Shelf 2 or 3 is the ergonomic "Golden Zone" (waist-to-chest level)
  const isErgonomicShelf = loc.shelf === 2 || loc.shelf === 3 || loc.kind === "Pick face";

  // If dispatch point exists and positions are available, check distance proximity
  if (dispatchPointId && positions[loc.id] && positions[dispatchPointId]) {
    const dPos = positions[dispatchPointId];
    const lPos = positions[loc.id];
    const dist = Math.abs(lPos.x - dPos.x) + Math.abs(lPos.y - dPos.y);
    return isErgonomicShelf || dist <= 12;
  }

  return isErgonomicShelf;
}

// ─── 1. Real-Time Move Impact Reasoner ────────────────────────────────────────
export function evaluateMoveImpact({
  move,
  locations,
  positions,
  pickingPoint,
  dispatchPoint,
  products,
  productClasses,
  picksByLocation,
}: {
  move: ScenarioMove;
  locations: Location[];
  positions: Record<string, Point>;
  pickingPoint?: string;
  dispatchPoint?: string;
  products: Product[];
  productClasses: Record<string, VelocityClass>;
  picksByLocation: Record<string, number>;
}): MoveReasoning {
  const fromLoc = locations.find((l) => l.id === move.from);
  const toLoc = locations.find((l) => l.id === move.to);
  const product = products.find((p) => p.id === move.productId);
  const prodName = product?.name || move.productId;
  const velocity = productClasses[move.productId] || "B (Medium)";

  // Distance calculation
  let distanceDelta = 0;
  const refPointId = dispatchPoint || pickingPoint;
  if (refPointId && positions[refPointId] && fromLoc && toLoc && positions[fromLoc.id] && positions[toLoc.id]) {
    const ref = positions[refPointId];
    const dFrom = Math.abs(positions[fromLoc.id].x - ref.x) + Math.abs(positions[fromLoc.id].y - ref.y);
    const dTo = Math.abs(positions[toLoc.id].x - ref.x) + Math.abs(positions[toLoc.id].y - ref.y);
    distanceDelta = dTo - dFrom; // Negative means closer to ref
  }

  // Velocity feedback
  let velocityTone: "positive" | "negative" | "neutral" = "neutral";
  let velocityMessage = "";
  const steps = Math.abs(Math.round(distanceDelta));

  if (velocity === "A (Fast)") {
    if (distanceDelta < -1) {
      velocityTone = "positive";
      velocityMessage = `Fast-mover '${prodName}' moved ${steps} grid units closer to Dispatch/Pick. Significantly cuts high-frequency pick travel.`;
    } else if (distanceDelta > 1) {
      velocityTone = "negative";
      velocityMessage = `Warning: High-velocity SKU '${prodName}' moved ${steps} units further away from Dispatch. This adds unnecessary picker transit.`;
    } else {
      velocityTone = "neutral";
      velocityMessage = `Fast-mover '${prodName}' relocated within similar transit range.`;
    }
  } else if (velocity === "C (Slow)") {
    if (distanceDelta > 1) {
      velocityTone = "positive";
      velocityMessage = `Slow-mover '${prodName}' moved out to perimeter, freeing up prime access slots for faster inventory.`;
    } else if (distanceDelta < -1) {
      velocityTone = "neutral";
      velocityMessage = `Slow-mover '${prodName}' moved closer to Dispatch. Note: Consider reserving prime bins for Class A fast-movers.`;
    } else {
      velocityTone = "neutral";
      velocityMessage = `Slow-mover '${prodName}' relocated to a compatible bin.`;
    }
  } else {
    velocityTone = distanceDelta < 0 ? "positive" : "neutral";
    velocityMessage = distanceDelta < 0
      ? `Medium-mover '${prodName}' shifted ${steps} units closer to operational points.`
      : `Medium-mover '${prodName}' moved ${steps} units.`;
  }

  // Ergonomics & Golden Zone feedback
  let ergonomicsTone: "positive" | "warning" | "neutral" = "neutral";
  let ergonomicsMessage = "";
  const toShelf = toLoc?.shelf;

  if (toShelf === 2 || toShelf === 3) {
    ergonomicsTone = "positive";
    ergonomicsMessage = `Placed on Shelf ${toShelf} (Golden Zone / waist-to-chest level) — optimum height for strain-free picking.`;
  } else if (toShelf === 1) {
    ergonomicsTone = velocity === "A (Fast)" ? "warning" : "neutral";
    ergonomicsMessage = `Placed on Shelf 1 (Bottom floor level) — pickers must bend or squat to reach this stock.`;
  } else if (toShelf === 4 || (toShelf && toShelf >= 4)) {
    ergonomicsTone = velocity === "A (Fast)" ? "warning" : "neutral";
    ergonomicsMessage = `Placed on Shelf ${toShelf} (Top high level) — requires reaching or step access. Suboptimal for frequent picks.`;
  } else {
    ergonomicsMessage = toLoc?.kind === "Pick face"
      ? "Positioned at a designated Pick face."
      : "Placed in general storage rack.";
  }

  // Product Category & Zone Affinity
  let affinityMessage: string | undefined;
  if (toLoc?.rack && product?.category) {
    const targetRack = toLoc.rack;
    affinityMessage = `Assigned to Rack ${targetRack} (${toLoc.zone || "Main floor"}).`;
  }

  return {
    moveId: move.id,
    productName: prodName,
    velocityClass: velocity,
    velocityTone,
    velocityMessage,
    ergonomicsTone,
    ergonomicsMessage,
    affinityMessage,
    distanceDeltaSteps: distanceDelta,
  };
}

// ─── 2. ABC Velocity & Golden Zone Placement Scorecard ───────────────────────
export function computePlacementScores({
  locations,
  baseLots,
  proposedLots,
  positions,
  dispatchPointId,
  productClasses,
}: {
  locations: Location[];
  baseLots: Lot[];
  proposedLots: Lot[];
  positions: Record<string, Point>;
  dispatchPointId?: string;
  productClasses: Record<string, VelocityClass>;
}): PlacementScorecard {
  const locMap = new Map(locations.map((l) => [l.id, l]));

  const getScore = (lots: Lot[]) => {
    let aTotal = 0, aInPrime = 0;
    let cTotal = 0, cInPrime = 0;

    for (const lot of lots) {
      if (lot.qty <= 0) continue;
      const loc = locMap.get(lot.location);
      if (!loc) continue;

      const cls = productClasses[lot.product];
      const isPrime = isPrimeLocation(loc, positions, dispatchPointId);

      if (cls === "A (Fast)") {
        aTotal += lot.qty;
        if (isPrime) aInPrime += lot.qty;
      } else if (cls === "C (Slow)") {
        cTotal += lot.qty;
        if (isPrime) cInPrime += lot.qty;
      }
    }

    const aPct = aTotal > 0 ? Math.round((aInInPrimeSafe(aInPrime, aTotal)) * 100) : 0;
    const cPct = cTotal > 0 ? Math.round((cInPrime / cTotal) * 100) : 0;

    return { aPct, cPct, aTotal, cTotal };
  };

  function aInInPrimeSafe(inPrime: number, total: number) {
    return Math.min(1, inPrime / Math.max(1, total));
  }

  const current = getScore(baseLots);
  const proposed = getScore(proposedLots);

  return {
    currentGoldenZonePct: current.aPct,
    proposedGoldenZonePct: proposed.aPct,
    currentWastedPrimePct: current.cPct,
    proposedWastedPrimePct: proposed.cPct,
    aItemsTotal: proposed.aTotal,
    cItemsTotal: proposed.cTotal,
  };
}

// ─── 3. Relocation Effort vs Daily Payback (ROI) ──────────────────────────────
export function computeRelocationROI({
  moves,
  distanceCurrent,
  distanceProposed,
  speedMPerMin = 50,
  metresPerUnit = 2,
}: {
  moves: ScenarioMove[];
  distanceCurrent: number | null;
  distanceProposed: number | null;
  speedMPerMin?: number;
  metresPerUnit?: number;
}): RelocationROI {
  const totalMoves = moves.length;
  const totalUnitsMoved = moves.reduce((sum, m) => sum + m.quantity, 0);

  // Physical labor estimation:
  // Setup overhead: 5 mins.
  // Travel between bins & scanning: 3 mins per move.
  // Handling: ~0.1 mins (6 seconds) per unit.
  const estimatedLaborMinutes = totalMoves > 0
    ? Math.round(5 + totalMoves * 3 + totalUnitsMoved * 0.1)
    : 0;

  // Travel distance delta
  let dailyPickMinutesSaved = 0;
  if (distanceCurrent !== null && distanceProposed !== null && distanceCurrent > distanceProposed) {
    const savedUnits = distanceCurrent - distanceProposed;
    const metersSaved = savedUnits * metresPerUnit;
    dailyPickMinutesSaved = Math.round((metersSaved / speedMPerMin) * 10) / 10;
  }

  let paybackDays: number | null = null;
  let paybackText = "No moves staged";

  if (totalMoves === 0) {
    paybackText = "No moves staged yet";
  } else if (dailyPickMinutesSaved <= 0) {
    paybackText = "Negative or zero travel savings — reorganization cost not recovered";
  } else {
    // Assuming 2 shifts/day (or daily activity = 1.5x simulation sample)
    const dailySavings = Math.max(1, dailyPickMinutesSaved);
    paybackDays = Math.round((estimatedLaborMinutes / dailySavings) * 10) / 10;

    if (paybackDays <= 1) paybackText = "Immediate payback (< 1 day)";
    else if (paybackDays <= 7) paybackText = `Payback in ~${paybackDays} operating days`;
    else paybackText = `Payback in ~${paybackDays} operating days (Long-term ROI)`;
  }

  return {
    totalMoves,
    totalUnitsMoved,
    estimatedLaborMinutes,
    dailyPickMinutesSaved,
    paybackDays,
    paybackText,
  };
}

// ─── 4. Aisle Congestion & Density Warning ────────────────────────────────────
export function computeAisleCongestion(
  locations: Location[],
  picksByLocation: Record<string, number>
): AisleCongestion[] {
  const totalPicks = Object.values(picksByLocation).reduce((sum, v) => sum + v, 0);
  if (totalPicks <= 0) return [];

  const picksByRack: Record<string, { zone: string; count: number }> = {};

  for (const loc of locations) {
    const count = picksByLocation[loc.id] || 0;
    if (!count) continue;
    const rackKey = loc.rack || "R01";
    if (!picksByRack[rackKey]) {
      picksByRack[rackKey] = { zone: loc.zone || "Main", count: 0 };
    }
    picksByRack[rackKey].count += count;
  }

  return Object.entries(picksByRack).map(([rackId, data]) => {
    const pickSharePct = Math.round((data.count / totalPicks) * 100);
    const isCongested = pickSharePct >= 35; // If a single rack draws over 35% of all traffic
    return {
      rackId,
      zone: data.zone,
      pickSharePct,
      isCongested,
      warning: isCongested
        ? `Rack ${rackId} (Zone ${data.zone}) accounts for ${pickSharePct}% of all pick volume. High picker traffic may cause aisle gridlock.`
        : undefined,
    };
  }).sort((a, b) => b.pickSharePct - a.pickSharePct);
}

// ─── 5. Scenario Decision Summary & Executive Verdict ─────────────────────────
export function generateScenarioDecisionSummary({
  scorecard,
  roi,
  congestion,
  distanceCurrent,
  distanceProposed,
  moves,
}: {
  scorecard: PlacementScorecard;
  roi: RelocationROI;
  congestion: AisleCongestion[];
  distanceCurrent: number | null;
  distanceProposed: number | null;
  moves: ScenarioMove[];
}): ScenarioDecisionSummary {
  const topGains: string[] = [];
  const risksAndTradeoffs: string[] = [];

  const distanceDiff = (distanceCurrent !== null && distanceProposed !== null)
    ? distanceCurrent - distanceProposed
    : 0;

  const distancePctSaved = (distanceCurrent && distanceCurrent > 0 && distanceDiff > 0)
    ? Math.round((distanceDiff / distanceCurrent) * 100)
    : 0;

  // Determine gains
  if (distanceDiff > 0) {
    topGains.push(`Cuts picker travel distance by ${distancePctSaved}% (~${Math.round(distanceDiff)} layout units).`);
  }
  if (scorecard.proposedGoldenZonePct > scorecard.currentGoldenZonePct) {
    const diff = scorecard.proposedGoldenZonePct - scorecard.currentGoldenZonePct;
    topGains.push(`Boosts Golden Zone placement of Class A fast-movers from ${scorecard.currentGoldenZonePct}% to ${scorecard.proposedGoldenZonePct}% (+${diff}%).`);
  }
  if (scorecard.proposedWastedPrimePct < scorecard.currentWastedPrimePct) {
    const diff = scorecard.currentWastedPrimePct - scorecard.proposedWastedPrimePct;
    topGains.push(`Freed ${diff}% of prime front bins previously blocked by slow-moving stock.`);
  }
  if (roi.paybackDays !== null && roi.paybackDays <= 3) {
    topGains.push(`Rapid labor investment recovery: ${roi.paybackText} (${roi.dailyPickMinutesSaved} mins saved daily).`);
  }

  // Determine risks / trade-offs
  if (distanceDiff < 0) {
    risksAndTradeoffs.push(`Proposed moves increase total travel distance by ${Math.abs(Math.round(distanceDiff))} units.`);
  }
  const severeCongestion = congestion.filter((c) => c.isCongested);
  if (severeCongestion.length > 0) {
    const rackNames = severeCongestion.map((c) => `Rack ${c.rackId} (${c.pickSharePct}%)`).join(", ");
    risksAndTradeoffs.push(`Traffic bottleneck risk: ${rackNames} handles over 35% of all warehouse picks.`);
  }
  if (roi.paybackDays !== null && roi.paybackDays > 14) {
    risksAndTradeoffs.push(`High physical moving effort (${roi.estimatedLaborMinutes} mins) takes ~${roi.paybackDays} days to break even.`);
  }
  if (moves.length === 0) {
    risksAndTradeoffs.push("No relocations staged yet. Test moving fast-movers to Pick faces or underused bins.");
  }

  // Verdict logic
  let verdict: ScenarioVerdict = "Marginal Benefit";
  let verdictTone: "positive" | "warning" | "danger" = "warning";
  let verdictExplanation = "";

  if (moves.length === 0) {
    verdict = "Marginal Benefit";
    verdictTone = "warning";
    verdictExplanation = "No proposed moves staged. The layout matches the current baseline.";
  } else if (distanceDiff < -5) {
    verdict = "Counterproductive";
    verdictTone = "danger";
    verdictExplanation = "The proposed relocations increase overall travel distance and lower picker efficiency.";
  } else if (distancePctSaved >= 10 && severeCongestion.length === 0 && (roi.paybackDays ?? 999) <= 7) {
    verdict = "Strongly Recommended";
    verdictTone = "positive";
    verdictExplanation = "Substantial travel reduction, superior Golden Zone utilization, and fast labor payback without aisle bottlenecking.";
  } else if (distancePctSaved >= 5 || scorecard.proposedGoldenZonePct > scorecard.currentGoldenZonePct + 10) {
    verdict = "Favorable with Trade-offs";
    verdictTone = "positive";
    verdictExplanation = "Meaningful travel or ergonomic improvements achieved, though requires monitoring aisle density or labor setup.";
  } else {
    verdict = "Marginal Benefit";
    verdictTone = "warning";
    verdictExplanation = "Minor layout impact. The operational benefits may not fully justify the warehouse labor required.";
  }

  return {
    verdict,
    verdictTone,
    verdictExplanation,
    topGains: topGains.length > 0 ? topGains : ["Maintains current operational baseline without regressions."],
    risksAndTradeoffs: risksAndTradeoffs.length > 0 ? risksAndTradeoffs : ["No significant operational bottlenecks detected."],
    scorecard,
    roi,
    congestion,
  };
}
