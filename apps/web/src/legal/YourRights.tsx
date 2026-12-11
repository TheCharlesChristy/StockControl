import MailOutlineRounded from "@mui/icons-material/MailOutlineRounded";
import { Button, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { useState, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { PRIVACY_PATH } from "../app/paths";
import { emailAddressOf, readInstallation } from "./installation";

interface RequestKind {
  readonly value: string;
  readonly label: string;
  /** Finishes "I would like to …", in the first person, as it is sent. */
  readonly sentence: string;
}

const REQUEST_KINDS: readonly RequestKind[] = [
  {
    value: "correct",
    label: "Correct something that is wrong",
    sentence: "ask for something recorded about me to be corrected",
  },
  {
    value: "erase",
    label: "Have my information deleted",
    sentence: "ask for my information to be deleted",
  },
  {
    value: "object",
    label: "Object to how my information is used",
    sentence: "object to how my information is being used",
  },
  {
    value: "restrict",
    label: "Pause how my information is used",
    sentence: "ask for the use of my information to be restricted while a question is settled",
  },
  {
    value: "other",
    label: "Something else about my information",
    sentence: "ask a question about my information",
  },
];

/**
 * What a person can ask of the business about their own information, and a way
 * to ask that leaves them with a record of having asked.
 *
 * Deliberately a prepared message rather than a form that posts to the server:
 * a request to a data controller can arrive in any form, so none of this is
 * gatekeeping, and an email the person sent is theirs to keep as proof of the
 * date. The one-month clock starts when the business receives it.
 */
export function YourRights({
  username,
  hideHeading = false,
}: {
  username: string;
  /** For a caller that already shows the title, such as a folded section. */
  hideHeading?: boolean;
}): ReactElement {
  const installation = readInstallation();
  const email = emailAddressOf(installation.contact);
  const [kindValue, setKindValue] = useState(REQUEST_KINDS[0]?.value ?? "correct");
  const [details, setDetails] = useState("");
  const kind = REQUEST_KINDS.find((candidate) => candidate.value === kindValue);

  const body =
    `I would like to ${kind?.sentence ?? "ask a question about my information"}.\n\n` +
    `My StockControl username is ${username}.\n\n` +
    (details.trim().length === 0 ? "" : `${details.trim()}\n\n`) +
    "Please confirm you have received this and tell me when to expect an answer.";
  const href =
    email === undefined
      ? undefined
      : `mailto:${email}?subject=${encodeURIComponent("A request about my information")}&body=${encodeURIComponent(body)}`;

  return (
    <Stack
      spacing={1}
      alignItems="flex-start"
      component="section"
      {...(hideHeading ? { "aria-label": "Your rights" } : { "aria-labelledby": "your-rights" })}
    >
      {!hideHeading && (
        <Typography variant="h4" component="h3" id="your-rights" sx={{ scrollMarginTop: 92 }}>
          Your rights
        </Typography>
      )}
      <Typography variant="body2" color="text.secondary">
        You can ask to have anything wrong corrected, your information deleted, how it is used
        paused, or to object to how it is used. Some things cannot be done — stock movements have to
        be kept for six years, for example — and you will be told why. The{" "}
        <RouterLink to={PRIVACY_PATH}>privacy notice</RouterLink> explains each one. You will get an
        answer within one month.
      </Typography>
      <Stack spacing={2} sx={{ width: "100%", maxWidth: 520, pt: 1 }}>
        <TextField
          select
          size="small"
          label="What would you like to do?"
          value={kindValue}
          onChange={(event) => setKindValue(event.target.value)}
        >
          {REQUEST_KINDS.map((candidate) => (
            <MenuItem key={candidate.value} value={candidate.value}>
              {candidate.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          size="small"
          label="Anything we should know (optional)"
          helperText="Leave out anything private you do not need to say."
          multiline
          minRows={2}
          value={details}
          onChange={(event) => setDetails(event.target.value)}
        />
        {href === undefined ? (
          <Typography variant="body2" color="text.secondary">
            {installation.contact === undefined
              ? "Ask your manager, or whoever set up your StockControl account. You can say it out loud: a request does not have to be written down."
              : `Send your request to ${installation.contact}. You can say it out loud: a request does not have to be written down.`}
          </Typography>
        ) : (
          <Button
            component="a"
            href={href}
            variant="outlined"
            startIcon={<MailOutlineRounded />}
            sx={{ alignSelf: "flex-start" }}
          >
            Write the email
          </Button>
        )}
      </Stack>
    </Stack>
  );
}
