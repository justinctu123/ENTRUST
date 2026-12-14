export const SHAPE_LABELS = {
  smooth: "圓潤",
  angular: "稜角",
  flat: "扁平",
} as const;

export type StoneShape = keyof typeof SHAPE_LABELS;

export function isStoneShape(value: unknown): value is StoneShape {
  return typeof value === "string" && Object.hasOwn(SHAPE_LABELS, value);
}
