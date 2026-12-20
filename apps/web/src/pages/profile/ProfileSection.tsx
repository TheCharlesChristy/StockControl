import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import { Accordion, AccordionDetails, AccordionSummary, Typography } from "@mui/material";
import type { ReactElement, ReactNode } from "react";
import { useLocation } from "react-router-dom";

/**
 * One part of the profile page, closed until it is wanted. A link that names it
 * (/profile#alerts, from the bell or the privacy pages) opens it, so a folded
 * section never hides the thing the person was sent here to find.
 */
export function ProfileSection({
  id,
  title,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly children: ReactNode;
}): ReactElement {
  const { hash } = useLocation();
  const asked = hash === `#${id}`;

  return (
    <Accordion
      /* Keyed so that following a link to an already-closed section opens it. */
      key={asked ? "asked" : "closed"}
      defaultExpanded={asked}
      disableGutters
      elevation={0}
      id={id}
      sx={{
        scrollMarginTop: 92,
        borderTop: "1px solid",
        borderColor: "divider",
        "&::before": { display: "none" },
      }}
    >
      <AccordionSummary expandIcon={<ExpandMoreRounded />} sx={{ minHeight: 56, px: 0 }}>
        <Typography variant="h4" component="h3">
          {title}
        </Typography>
      </AccordionSummary>
      <AccordionDetails sx={{ px: 0, pt: 0 }}>{children}</AccordionDetails>
    </Accordion>
  );
}
