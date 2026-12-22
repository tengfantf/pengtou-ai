import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export function sourceScope(v, source, shared, destination = v.active) {
  return JSON.stringify([
    v.loginId,
    shared ? "shared" : destination,
    source?.tool,
    source?.stamp,
  ]);
}

// Only the guide coordinates multiple editors. Each editor keeps its own
// selection and uses the same save operation as its standalone screen.
export function useSetupDraft(cache, key) {
  const save = useRef(null);
  const [state, setState] = useState(null);
  const status = state && state.key === key ? state.value : "";
  const setStatus = useCallback((value) => setState({ key, value }), [key]);
  // List data outlives a successful save. Dirty selections can be discarded
  // independently, including when the user explicitly deselects everything.
  const listKey = key + "/list";
  const list = useMemo(() => cache?.get(listKey) ?? {}, [cache, listKey]);
  useLayoutEffect(() => {
    cache?.set(listKey, list);
  }, [cache, listKey, list]);
  return {
    save,
    status,
    setStatus,
    initial: cache?.get(key),
    cache,
    key,
    list,
  };
}

export function useSetupSave(draft, status, save, selection) {
  useImperativeHandle(draft?.save, () => (status ? save : null));
  const notify = draft?.setStatus;
  useLayoutEffect(() => {
    if (!draft?.cache) return;
    if (selection != null) draft.cache.set(draft.key, selection);
    else draft.cache.delete(draft.key);
  }, [draft, selection]);
  useLayoutEffect(() => {
    notify?.(status);
    return () => notify?.("");
  }, [notify, status]);
}
