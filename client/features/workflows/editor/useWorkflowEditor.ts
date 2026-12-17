import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { Workflow } from '@shared/workflows';
import { detailOf, messageOf } from '@/lib/http';
import { workflowsApi } from '../api';
import { graphOf, type Graph } from './graph';

/** How long the editor sits still before it writes. Long enough that a drag is one save, short
 *  enough that nobody who closes the tab loses work they would remember doing. */
const SAVE_DEBOUNCE_MS = 700;

export type SaveState = 'clean' | 'pending' | 'saving' | 'error';

/** What is selected on the canvas. One thing at a time; the inspector shows whatever it is. */
export type Selection = { kind: 'step'; id: string } | { kind: 'edge'; id: string } | { kind: 'trigger' } | null;

export interface WorkflowEditor {
  workflow: Workflow | null;
  graph: Graph | null;
  loading: boolean;
  error: string | null;
  saveState: SaveState;
  selection: Selection;
  select: (selection: Selection) => void;
  /** Apply a pure change from graph.ts. Pass `transient` for the frames of a drag, which must not
   *  each become an undo step or a save. */
  apply: (change: (graph: Graph) => Graph, options?: { transient?: boolean }) => void;
  /** End a transient gesture: one history entry for the whole drag, then a save. */
  commit: () => void;
  /** Write now rather than on the debounce; resolves false if the write failed. */
  flush: () => Promise<boolean>;
  rename: (name: string) => void;
  setAllowPush: (allow: boolean) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  reload: () => Promise<void>;
}

/** Deep enough for a session's worth of mistakes, shallow enough to stay in memory without thought. */
const HISTORY_LIMIT = 50;

export function useWorkflowEditor(workflowId: string): WorkflowEditor {
  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  const [graph, setGraph] = useState<Graph | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('clean');
  const [selection, setSelection] = useState<Selection>(null);

  const past = useRef<Graph[]>([]);
  const future = useRef<Graph[]>([]);
  const [historyTick, setHistoryTick] = useState(0);
  /** The graph as the server last accepted it, so a save is skipped when nothing really changed. */
  const saved = useRef<Graph | null>(null);
  const pending = useRef<Graph | null>(null);
  /** The snapshot a transient gesture started from: the one that goes onto the undo stack. */
  const gestureStart = useRef<Graph | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const loaded = await workflowsApi.read(workflowId);
      const next = graphOf(loaded);
      setWorkflow(loaded);
      setGraph(next);
      saved.current = next;
      past.current = [];
      future.current = [];
      setHistoryTick((n) => n + 1);
      setError(null);
    } catch (err) {
      setError(detailOf(err) ? `${messageOf(err)} — ${detailOf(err)}` : messageOf(err));
    } finally {
      setLoading(false);
    }
  }, [workflowId]);

  useEffect(() => {
    void load();
  }, [load]);

  const apply = useCallback<WorkflowEditor['apply']>((change, options) => {
    setGraph((current) => {
      if (!current) return current;
      const next = change(current);
      if (next === current) return current;
      if (options?.transient) {
        // Remember where the gesture began; the history entry is written once, on commit.
        if (!gestureStart.current) gestureStart.current = current;
      } else {
        past.current = [...past.current, current].slice(-HISTORY_LIMIT);
        future.current = [];
        setHistoryTick((n) => n + 1);
      }
      pending.current = next;
      return next;
    });
    if (!options?.transient) setSaveState('pending');
  }, []);

  const commit = useCallback(() => {
    if (gestureStart.current) {
      past.current = [...past.current, gestureStart.current].slice(-HISTORY_LIMIT);
      future.current = [];
      gestureStart.current = null;
      setHistoryTick((n) => n + 1);
    }
    setSaveState((state) => (state === 'saving' ? state : 'pending'));
  }, []);

  const undo = useCallback(() => {
    setGraph((current) => {
      const previous = past.current[past.current.length - 1];
      if (!current || !previous) return current;
      past.current = past.current.slice(0, -1);
      future.current = [...future.current, current];
      pending.current = previous;
      setHistoryTick((n) => n + 1);
      setSaveState('pending');
      return previous;
    });
  }, []);

  const redo = useCallback(() => {
    setGraph((current) => {
      const next = future.current[future.current.length - 1];
      if (!current || !next) return current;
      future.current = future.current.slice(0, -1);
      past.current = [...past.current, current];
      pending.current = next;
      setHistoryTick((n) => n + 1);
      setSaveState('pending');
      return next;
    });
  }, []);

  /** The newest graph, for a write that is not driven by a render — see `flush`. */
  const latestGraph = useRef<Graph | null>(null);
  latestGraph.current = graph;

  /**
   * Write now, and say whether the file on disk matches what is on screen.
   *
   * The run endpoint reads the stored file, so running within the debounce window would otherwise
   * run the graph as it was a moment ago — the one case where "it saves itself" is not enough.
   */
  const flush = useCallback(async (): Promise<boolean> => {
    const snapshot = pending.current ?? latestGraph.current;
    if (!snapshot) return true;
    if (saved.current && JSON.stringify(saved.current) === JSON.stringify(snapshot)) {
      setSaveState('clean');
      return true;
    }
    setSaveState('saving');
    try {
      const updated = await workflowsApi.saveGraph(workflowId, snapshot);
      saved.current = snapshot;
      setWorkflow(updated);
      // A change made while the write was in flight leaves it pending, so nothing is lost.
      setSaveState((state) => (state === 'saving' ? 'clean' : state));
      return true;
    } catch (err: unknown) {
      setSaveState('error');
      toast.error(messageOf(err), { description: detailOf(err) });
      return false;
    }
  }, [workflowId]);

  // One debounced write, restarted by every change. The graph is small (a few KB), so the whole
  // thing goes each time rather than a diff — a patch protocol would be more code to get wrong than
  // the bytes are worth on localhost.
  useEffect(() => {
    if (saveState !== 'pending' || !graph) return;
    const timer = setTimeout(() => void flush(), SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [saveState, graph, flush]);

  const rename = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      setWorkflow((current) => (current ? { ...current, name: trimmed } : current));
      void workflowsApi.rename(workflowId, trimmed).catch((err: unknown) => {
        toast.error(messageOf(err), { description: detailOf(err) });
      });
    },
    [workflowId]
  );

  const setAllowPush = useCallback(
    (allow: boolean) => {
      setWorkflow((current) => (current ? { ...current, allowPush: allow } : current));
      void workflowsApi.setAllowPush(workflowId, allow).catch((err: unknown) => {
        // Put it back: a switch that stayed on after the server refused would say this workflow can
        // push when it cannot, which is the one direction this must never be wrong in.
        setWorkflow((current) => (current ? { ...current, allowPush: !allow } : current));
        toast.error(messageOf(err), { description: detailOf(err) });
      });
    },
    [workflowId]
  );

  return {
    workflow,
    graph,
    loading,
    error,
    saveState,
    selection,
    select: setSelection,
    apply,
    commit,
    flush,
    rename,
    setAllowPush,
    undo,
    redo,
    // `historyTick` is what makes these recompute; the stacks live in refs so a drag does not
    // re-render the editor on every frame.
    canUndo: historyTick >= 0 && past.current.length > 0,
    canRedo: historyTick >= 0 && future.current.length > 0,
    reload: load
  };
}
