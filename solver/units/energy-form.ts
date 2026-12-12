import { parseCompound } from "./parse-compound";
import { SCALE_UNIT_MAP } from "./scale-unit-data";

// A moment (N·m) and an energy (J) have the same dimension, so the dimension alone
// cannot say which to show. What the inputs were written in can: a result built from
// forces or stresses reads as N·m, one built from energies reads as J.
export type UnitForm = "force" | "energy";

/** Document setting for how an energy-dimension result is shown. */
export type EnergyUnit = "auto" | "J" | "N*m";

export function unitForm(unitStr: string): UnitForm | undefined {
  let form: UnitForm | undefined;
  for (const { symbol } of parseCompound(unitStr)) {
    if (symbol === "ft-lbf") { form = "force"; continue; }
    const si = SCALE_UNIT_MAP.get(symbol)?.conv_unit ?? symbol;
    if (si === "J" || si === "W") return "energy";
    if (si === "N" || si === "Pa") form = "force";
  }
  return form;
}

/** Energy wins over force: E + F*d is an energy balance. */
export function mergeForms(forms: (UnitForm | undefined)[]): UnitForm | undefined {
  if (forms.includes("energy")) return "energy";
  if (forms.includes("force")) return "force";
  return undefined;
}
