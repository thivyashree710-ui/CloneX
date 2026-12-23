import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../services/api";
import type { ImageItem, Query } from "../types";

export const PAGE = 200;

/** Lazily loaded, windowed view of a (possibly 100k-item) folder listing: only pages near the viewport are fetched. */
export function useImages(query: Query | null) {
  const [total, setTotal] = useState(0);
  const [extCounts, setExtCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const pages = useRef(new Map<number, ImageItem[]>());
  const inflight = useRef(new Set<number>());
  const gen = useRef(0);
  const qref = useRef<Query | null>(query);
  qref.current = query;
  const key = query ? JSON.stringify(query) : "";

  const fetchPage = useCallback(async (p: number, g: number, refresh = false) => {
    const q = qref.current;
    if (!q || inflight.current.has(p)) return;
    inflight.current.add(p);
    try {
      const r = await api.images(q, p * PAGE, PAGE, refresh);
      if (g !== gen.current) return;
      pages.current.set(p, r.items);
      setTotal(r.total); setExtCounts(r.ext_counts); setError(null);
      setTick((t) => t + 1);
    } catch (e) {
      if (g === gen.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      inflight.current.delete(p);
      if (g === gen.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    gen.current++;
    pages.current = new Map(); inflight.current = new Set();
    setTotal(0); setError(null);
    if (!query) { setLoading(false); setExtCounts({}); return; }
    setLoading(true);
    void fetchPage(0, gen.current, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const ensure = useCallback((start: number, end: number) => {
    const g = gen.current;
    for (let p = Math.floor(Math.max(0, start) / PAGE); p <= Math.floor(Math.max(0, end) / PAGE); p++) {
      if (!pages.current.has(p) && !inflight.current.has(p)) void fetchPage(p, g);
    }
  }, [fetchPage]);

  const getItem = useCallback((i: number): ImageItem | undefined => pages.current.get(Math.floor(i / PAGE))?.[i % PAGE], []);

  const refresh = useCallback(() => {
    gen.current++;
    pages.current = new Map(); inflight.current = new Set();
    setLoading(true);
    void fetchPage(0, gen.current, true);
  }, [fetchPage]);

  return { total, extCounts, loading, error, ensure, getItem, refresh };
}
