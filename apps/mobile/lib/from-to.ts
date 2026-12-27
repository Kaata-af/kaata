// Keep each role attached to its own name. A single line with an arrow can
// reverse the meaning when the names and the page use different scripts.
export const fromTo = [
  { side: "from", party: "sender", place: "origin", receipt: "از طرف" },
  { side: "to", party: "recipient", place: "destination", receipt: "برای" },
] as const;

// Conversion reviews start with the currency being converted, even when
// that is the second ledger leg.
export function transferSides(source?: "from" | "to" | null) {
  const sides = fromTo.map(({ side }) => side);
  return source === "to" ? sides.reverse() : sides;
}
