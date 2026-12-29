/** What a dataset import's fields must look like, or a plain sentence saying what is wrong. Fields not sent are fine. */
export function importFieldsProblem(body: Record<string, unknown>): string | null {
  const text = (v: unknown) => v === undefined || v === null || typeof v === "string";
  if (!text(body.datasetName) || (typeof body.datasetName === "string" && body.datasetName.length > 500)) return "Invalid dataset name";
  if (!text(body.localAlias) || (typeof body.localAlias === "string" && body.localAlias.length > 200)) return "Invalid alias";
  if (!text(body.cachedValues)) return "Invalid values";
  if (!text(body.matrixSize) || (typeof body.matrixSize === "string" && body.matrixSize.length > 100)) return "Invalid size";
  const n = body.datapointCount;
  if (n !== undefined && n !== null && !(Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 2_147_483_647)) return "Invalid count";
  if (body.needsUpdate !== undefined && body.needsUpdate !== null && typeof body.needsUpdate !== "boolean") return "Invalid flag";
  return null;
}
