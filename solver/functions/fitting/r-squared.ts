// Coefficient of determination: r² = 1 − Σ(y − ŷ)² / Σ(y − ȳ)².
export function rSquared(ys: number[], predicted: number[]): number {
  const n = Math.min(ys.length, predicted.length);
  if (n === 0) return 0;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += ys[i];
  mean /= n;
  let ssRes = 0, ssTot = 0;
  for (let i = 0; i < n; i++) {
    ssRes += (ys[i] - predicted[i]) ** 2;
    ssTot += (ys[i] - mean) ** 2;
  }
  return ssTot === 0 ? (ssRes === 0 ? 1 : 0) : 1 - ssRes / ssTot;
}
