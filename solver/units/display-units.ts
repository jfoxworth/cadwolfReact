import { SCALE_UNIT_MAP } from "./scale-unit-data";
import { PARSE_UNIT_MAP } from "./parse-unit-data";
import { parseCompound } from "./parse-compound";

// Display units: the units an equation's result can be shown in. The solver always works in SI; a display unit only
// changes the number and the label that are shown, never the value other blocks receive.

/** The multiplier from a unit expression to SI (1 ft = 0.3048), or null when the unit is unknown or is not a plain
 *  multiple of an SI unit (temperature in C or F has an offset, so it is left out). */
export function unitToSiFactor(unit: string, depth = 0): number | null {
  if (depth > 4) return null;
  const terms = parseCompound(unit);
  if (terms.length === 0) return null;
  let factor = 1;
  for (const { symbol, power } of terms) {
    let f: number | null;
    const scaled = SCALE_UNIT_MAP.get(symbol);
    if (scaled) {
      if (!Number.isFinite(scaled.conv_factor)) return null; // C, F, R: offset conversions
      if (scaled.conv_unit === symbol) f = PARSE_UNIT_MAP.has(symbol) ? scaled.conv_factor : null;
      else {
        const inner = unitToSiFactor(scaled.conv_unit, depth + 1);
        f = inner === null ? null : scaled.conv_factor * inner;
      }
    } else {
      f = PARSE_UNIT_MAP.has(symbol) ? 1 : null;
    }
    if (f === null) return null;
    factor *= Math.pow(f, power);
  }
  return factor;
}

/** The SI base-unit exponents of a unit expression: [A, K, s, m, kg, cd, mol, rad]. Follows a scaled unit to the unit
 *  it converts to, so "mph" (which converts to "m/s") gets the dimensions of a speed. */
function unitDims(unit: string, depth = 0): number[] | null {
  if (depth > 4) return null;
  const terms = parseCompound(unit);
  if (terms.length === 0) return null;
  const arr = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const { symbol, power } of terms) {
    const scaled = SCALE_UNIT_MAP.get(symbol);
    let d: number[] | null;
    if (scaled && scaled.conv_unit !== symbol) d = unitDims(scaled.conv_unit, depth + 1);
    else d = PARSE_UNIT_MAP.has(symbol) ? [...PARSE_UNIT_MAP.get(symbol)!.baseArray] : null;
    if (!d) return null;
    for (let i = 0; i < 8; i++) arr[i] += d[i] * power;
  }
  return arr;
}

// Units worth offering. Each is kept only if the solver can resolve it, and it is offered only for results of the
// same dimensions, so a force never lists a length. Prefixed units beyond the common ones are omitted on purpose.
const CANDIDATES = [
  // length, area, volume
  "nm", "um", "mm", "cm", "m", "km", "in", "ft", "yards",
  "mm^2", "cm^2", "m^2", "km^2", "in^2", "ft^2",
  "mm^3", "cm^3", "m^3", "in^3", "ft^3",
  // mass, density
  "mg", "g", "kg", "lb", "slug",
  "kg/m^3", "g/cm^3", "lb/ft^3", "lb/in^3", "slug/ft^3",
  // time
  "ms", "s", "minute", "hour", "days",
  // force, force per length, pressure and stress
  "N", "kN", "MN", "lbf", "kip",
  "N/m", "kN/m", "lbf/ft", "lbf/in",
  "Pa", "kPa", "MPa", "GPa", "bar", "psi", "ksi", "psf", "atm",
  // energy and moment, power
  "J", "kJ", "MJ", "N*m", "kN*m", "ft*lbf", "in*lbf", "Btu", "kWh",
  "W", "kW", "MW", "hp",
  // speed, acceleration, flow
  "m/s", "mm/s", "cm/s", "km/hour", "ft/s", "in/s", "mph",
  "m/s^2", "ft/s^2",
  "m^3/s", "cm^3/s", "ft^3/s", "in^3/s", "m^3/hour", "ft^3/minute",
  "kg/s", "g/s", "lb/s", "lb/minute", "lb/hour", "slug/s",
  // viscosity
  "Pa*s", "mPa*s", "lbf*s/ft^2",
  // angle and angular speed
  "rad", "deg", "rad/s", "deg/s",
];

interface Entry { unit: string; dims: number[]; factor: number }
let table: Entry[] | null = null;

function entries(): Entry[] {
  if (table) return table;
  table = [];
  for (const unit of CANDIDATES) {
    const dims = unitDims(unit);
    const factor = unitToSiFactor(unit);
    if (dims && factor !== null && factor > 0 && Number.isFinite(factor)) table.push({ unit, dims, factor });
  }
  return table;
}

const sameDims = (a: ArrayLike<number>, b: ArrayLike<number>) => Array.from({ length: 8 }, (_, i) => (a[i] ?? 0) === (b[i] ?? 0)).every(Boolean);

/** The display units offered for a result with these SI base-unit exponents (empty for a plain number). */
export function displayUnitOptions(baseUnits: ArrayLike<number> | undefined): string[] {
  if (!baseUnits || !Array.from(baseUnits).some((v) => v !== 0)) return [];
  return entries().filter((e) => sameDims(e.dims, baseUnits)).map((e) => e.unit);
}

/** The factor that turns an SI value into `unit`'s number (divide by it), or null if `unit` does not fit these dimensions. */
export function displayUnitFactor(baseUnits: ArrayLike<number> | undefined, unit: string | undefined): number | null {
  if (!unit || !baseUnits) return null;
  const e = entries().find((x) => x.unit === unit);
  return e && sameDims(e.dims, baseUnits) ? e.factor : null;
}
