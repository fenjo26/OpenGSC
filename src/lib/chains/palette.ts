// Colours of the stacked chain charts — shared by the site page's chain modal and /chains, so one
// domain keeps the same colour in both places when it sits at the same position.

export const CHAIN_PALETTE = ["#94A3B8", "#3B82F6", "#10B981", "#F59E0B", "#8B5CF6", "#EF4444", "#0EA5E9"] as const;
export const REST_COLOR = "#64748B";

/** Colour of the i-th series. The first seven come from the palette, the rest are spread around
 *  the colour wheel by the golden angle, so colours do not repeat below ~30 series. */
export function chainColor(i: number): string {
  if (i >= 0 && i < CHAIN_PALETTE.length) return CHAIN_PALETTE[i];
  const hue = Math.round((i * 137.508) % 360);
  return `hsl(${hue} 65% 58%)`;
}
