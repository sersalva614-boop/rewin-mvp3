export function psychoPrice(eur: number): number {
  // Round up to nearest 10 then minus 1 (e.g., 299)
  return Math.ceil(eur / 10) * 10 - 1;
}

export function marginForModel(model: string): number {
  // Simple heuristic (tweak later in admin)
  const m = /iPhone\s+(\d+)/i.exec(model);
  const num = m ? Number(m[1]) : 11;
  if (num >= 14) return 0.20;
  if (num === 13) return 0.25;
  if (num === 12) return 0.30;
  return 0.35;
}
