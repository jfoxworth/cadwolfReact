// Reads a number written in an equation. Unlike parseFloat, it takes the WHOLE token or nothing: parseFloat read "5!" as 5,
// "50%" as 50 and "1.2.3" as 1.2, so a mistake gave a wrong number instead of an error. Returns NaN when the token is not
// exactly a number. "Infinity" and "-Infinity" are numbers (a result that was too large to hold is passed on as one).
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

export function strictNumber(token: string): number {
  const unwrapped = token.replace(/^\((-?.+)\)$/, "$1").replace(/,/g, "");
  if (unwrapped === "Infinity" || unwrapped === "+Infinity") return Infinity;
  if (unwrapped === "-Infinity") return -Infinity;
  return NUMBER.test(unwrapped) ? parseFloat(unwrapped) : NaN;
}
