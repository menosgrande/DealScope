/* cache.js — Exact計算結果のインメモリCache (Canonical Key専用) */
(function (root) {
  'use strict';
  const cache = new Map();
  const MAX_ENTRIES = 200; // 長時間のセッションで無制限に溜め込まないための上限
  let hits = 0, misses = 0;
  function get(key) {
    if (cache.has(key)) { hits++; return cache.get(key); }
    misses++;
    return null;
  }
  function set(key, value) {
    if (cache.has(key)) cache.delete(key); // 更新時は末尾へ移し、古い順の追い出し対象から外す
    cache.set(key, value);
    while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
  }
  function clear() { cache.clear(); hits = 0; misses = 0; }
  function stats() {
    const total = hits + misses;
    return { hits, misses, hitRate: total === 0 ? 0 : hits / total, size: cache.size };
  }
  const api = { get, set, clear, stats };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DealCache = api;
})(typeof window !== 'undefined' ? window : globalThis);
