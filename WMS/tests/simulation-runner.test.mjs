import test from "node:test";
import assert from "node:assert/strict";

// Pure state-machine test matching useSimulationRunner logic
function createRunner(initialInputs, validate, compute) {
  let draft = { ...initialInputs };
  let snapshot = null;
  let errors = {};
  let compareMode = false;

  const isDirty = () => snapshot !== null && JSON.stringify(draft) !== JSON.stringify(snapshot.inputs);
  const canCompareOrExport = () => snapshot !== null && !isDirty();

  return {
    get state() {
      return { draft, snapshot, errors, compareMode, isDirty: isDirty(), canCompareOrExport: canCompareOrExport() };
    },
    setDraft(next) {
      draft = { ...draft, ...next };
      compareMode = false;
    },
    run() {
      const errs = validate(draft);
      if (Object.keys(errs).length > 0) {
        errors = errs;
        return false;
      }
      errors = {};
      snapshot = { inputs: JSON.parse(JSON.stringify(draft)), result: compute(draft) };
      return true;
    },
    toggleCompare() {
      if (canCompareOrExport()) compareMode = !compareMode;
    },
    reset() {
      draft = { ...initialInputs };
      snapshot = null;
      errors = {};
      compareMode = false;
    },
  };
}

test("button states: before Run, after Run, invalid input, after edit, after Reset", () => {
  const runner = createRunner(
    { period: 30 },
    (d) => (d.period === null || d.period < 1 ? { period: "Min 1 day" } : {}),
    (d) => ({ doubled: d.period * 2 })
  );

  // 1. Before Run
  assert.equal(runner.state.snapshot, null);
  assert.equal(runner.state.canCompareOrExport, false);
  assert.equal(runner.state.isDirty, false);

  // 2. Invalid input keeps Run from creating snapshot
  runner.setDraft({ period: null });
  assert.equal(runner.run(), false);
  assert.equal(runner.state.snapshot, null);
  assert.equal(runner.state.errors.period, "Min 1 day");

  // 3. Valid Run creates snapshot & enables Compare/Export
  runner.setDraft({ period: 10 });
  assert.equal(runner.run(), true);
  assert.deepEqual(runner.state.snapshot.result, { doubled: 20 });
  assert.equal(runner.state.canCompareOrExport, true);
  assert.equal(runner.state.isDirty, false);

  runner.toggleCompare();
  assert.equal(runner.state.compareMode, true);

  // 4. Editing input marks dirty, closes Compare, disables Compare/Export
  runner.setDraft({ period: 15 });
  assert.equal(runner.state.isDirty, true);
  assert.equal(runner.state.compareMode, false);
  assert.equal(runner.state.canCompareOrExport, false);

  // 5. Reset clears snapshot, errors, Compare, and restores defaults
  runner.reset();
  assert.equal(runner.state.snapshot, null);
  assert.deepEqual(runner.state.draft, { period: 30 });
  assert.equal(runner.state.compareMode, false);
  assert.equal(runner.state.canCompareOrExport, false);
});
