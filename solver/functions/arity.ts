// How many arguments each of these functions takes: [fewest, most]. A call with another count is an error that says so.
// Before this, sin(1, 2) ignored the 2 and sqrt(), mod(5) and max() answered 0 or Infinity.
// Only functions whose count is certain are listed; the others check their own arguments. Names are lower case.
const ONE: [number, number] = [1, 1];
const TWO: [number, number] = [2, 2];
const ONE_OR_TWO: [number, number] = [1, 2];
const ONE_OR_MORE: [number, number] = [1, Infinity];

const table: Record<string, [number, number]> = {};
const set = (names: string, range: [number, number]) => { for (const n of names.split(/\s+/)) if (n) table[n] = range; };

set(`sin cos tan asin acos atan sinh cosh tanh asinh acosh atanh sec csc cot asec acsc acot asech acsch acoth
     abs floor ceil trunc sqrt cbrt exp expm1 log1p ln log2 log10 deg2rad rad2deg factorial erf erfc gamma lgamma sinc
     isnan isinf det transpose trace fliplr flipud conj real imag`, ONE);
set("atan2 mod hypot gcd lcm nchoosek root power dotmult dotdiv cross", TWO);
set("sign", [1, 4]);
set("round log ones zeros identity size", ONE_OR_TWO);
set("max min maxu minu sum mean median mode range", ONE_OR_MORE);

/** A message when the call has the wrong number of arguments, or null. `count` is the number of arguments written. */
export function arityError(name: string, count: number): string | null {
  const range = table[name];
  if (!range || (count >= range[0] && count <= range[1])) return null;
  const [lo, hi] = range;
  const plural = (n: number) => `${n} argument${n === 1 ? "" : "s"}`;
  const needs = hi === Infinity ? `at least ${plural(lo)}` : lo === hi ? plural(lo) : `${lo} or ${hi} arguments`;
  return `${name}() takes ${needs}, but was given ${count}.`;
}
