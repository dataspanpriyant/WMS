import { useCallback, useMemo, useState } from "react";

export type SimulationSnapshot<TInputs, TResult> = {
  inputs: TInputs;
  result: TResult;
  ranAt: string;
};

export function useSimulationRunner<TInputs, TResult>({
  initialInputs,
  validate,
  compute,
}: {
  initialInputs: TInputs;
  validate: (inputs: TInputs) => Record<string, string>;
  compute: (inputs: TInputs) => TResult;
}) {
  const [draft, setDraftState] = useState<TInputs>(initialInputs);
  const [snapshot, setSnapshot] = useState<SimulationSnapshot<TInputs, TResult> | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [compareMode, setCompareMode] = useState<boolean>(false);

  const isDirty = useMemo(() => {
    if (!snapshot) return false;
    return JSON.stringify(draft) !== JSON.stringify(snapshot.inputs);
  }, [draft, snapshot]);

  const setDraft = useCallback(
    (updater: TInputs | ((prev: TInputs) => TInputs)) => {
      setDraftState(updater);
      setCompareMode(false);
    },
    []
  );

  const runWith = useCallback((inputs: TInputs) => {
    const validationErrors = validate(inputs);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return false;
    }
    setErrors({});
    const result = compute(inputs);
    setSnapshot({
      inputs: JSON.parse(JSON.stringify(inputs)) as TInputs,
      result,
      ranAt: new Date().toISOString(),
    });
    return true;
  }, [validate, compute]);

  const run = useCallback(() => runWith(draft), [draft, runWith]);

  const reset = useCallback(
    (nextDefaults?: TInputs) => {
      setDraftState(nextDefaults ?? initialInputs);
      setSnapshot(null);
      setErrors({});
      setCompareMode(false);
    },
    [initialInputs]
  );

  const canCompareOrExport = snapshot !== null && !isDirty;

  return {
    draft,
    setDraft,
    snapshot,
    isDirty,
    errors,
    compareMode,
    setCompareMode,
    canCompareOrExport,
    run,
    runWith,
    reset,
  };
}
