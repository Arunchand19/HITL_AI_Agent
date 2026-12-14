export async function fxRate(from, to, fetchImpl = fetch) {
  if (from === to) return 1;
  const res = await fetchImpl(`https://api.frankfurter.app/latest?from=${from}&to=${to}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`FX HTTP ${res.status}`);
  const rate = (await res.json())?.rates?.[to];
  if (!(rate > 0)) throw new Error(`no ${from}->${to} rate`);
  return rate;
}
