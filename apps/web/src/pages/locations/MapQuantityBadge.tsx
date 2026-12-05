import type { ReactElement } from "react";

const BADGE_HEIGHT_PIXELS = 20;
const BADGE_FONT_PIXELS = 12;
const CHARACTER_PIXELS = 7.4;
const BADGE_PADDING_PIXELS = 12;

interface MapQuantityBadgeProps {
  /** The shape's top-right corner, in map units. */
  readonly x: number;
  readonly y: number;
  readonly text: string;
  readonly scale: number;
}

/**
 * How many of the item a place holds, pinned to its corner. Sized in screen
 * pixels rather than map units so the number stays legible at any zoom.
 */
export function MapQuantityBadge({ x, y, text, scale }: MapQuantityBadgeProps): ReactElement {
  const width = Math.max(
    BADGE_HEIGHT_PIXELS,
    text.length * CHARACTER_PIXELS + BADGE_PADDING_PIXELS,
  );
  const unit = 1 / scale;
  /* Centred on the corner, so it never hides the shape's own name. */
  const left = x - (width * unit) / 2;
  const top = y - (BADGE_HEIGHT_PIXELS * unit) / 2;

  return (
    <g data-testid="quantity-badge">
      <rect
        x={left}
        y={top}
        width={width * unit}
        height={BADGE_HEIGHT_PIXELS * unit}
        rx={(BADGE_HEIGHT_PIXELS / 2) * unit}
        fill="#071B3A"
        stroke="#FFFFFF"
        strokeWidth={1.5 * unit}
      />
      <text
        x={x}
        y={y}
        textAnchor="middle"
        dominantBaseline="central"
        fill="#FFFFFF"
        fontSize={BADGE_FONT_PIXELS * unit}
        fontWeight="700"
        style={{ userSelect: "none" }}
      >
        {text}
      </text>
    </g>
  );
}
