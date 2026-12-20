import type { SxProps, Theme } from "@mui/material";
import { keyframes } from "@mui/material/styles";

const fadeIn = keyframes`from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; }`;
const shimmer = keyframes`from { background-position: 100% 0; } to { background-position: -100% 0; }`;
const pulse = keyframes`0%, 100% { opacity: 0.25; } 50% { opacity: 1; }`;

/*
 * Every movement here is decoration, so each is switched off for somebody who
 * has asked their device to reduce motion.
 */
const calm = "@media (prefers-reduced-motion: reduce)";

export const fadeInSx: SxProps<Theme> = {
  animation: `${fadeIn} 220ms ease-out`,
  [calm]: { animation: "none" },
};

/** Grey text with a light sweeping across it: "it is working on it". */
export const shimmerSx = {
  color: "transparent",
  backgroundImage: "linear-gradient(90deg, #7b869f 35%, #172033 50%, #7b869f 65%)",
  backgroundSize: "200% 100%",
  backgroundClip: "text",
  WebkitBackgroundClip: "text",
  animation: `${shimmer} 1.6s linear infinite`,
  [calm]: { animation: "none", color: "text.secondary", backgroundImage: "none" },
} as const;

/** The soft dot at the end of a reply that is still being written. */
export const cursorSx = {
  display: "inline-block",
  width: 9,
  height: 9,
  borderRadius: "50%",
  bgcolor: "text.primary",
  ml: 0.5,
  verticalAlign: "middle",
  animation: `${pulse} 1.1s ease-in-out infinite`,
  [calm]: { animation: "none" },
} as const;
