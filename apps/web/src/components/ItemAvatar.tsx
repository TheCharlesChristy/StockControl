import { Avatar, type SxProps, type Theme } from "@mui/material";
import type { ReactElement } from "react";

import { ImagePreview } from "./ImagePreview";

interface ItemAvatarProps {
  readonly name: string;
  readonly photoUrl: string | null | undefined;
  readonly size?: number;
  readonly sx?: SxProps<Theme>;
}

/**
 * A part's photo, small, beside its name. A part with no photo gets nothing: a
 * coloured letter in its place looks like it means something and does not.
 */
export function ItemAvatar({
  name,
  photoUrl,
  size = 40,
  sx,
}: ItemAvatarProps): ReactElement | null {
  if (photoUrl === null || photoUrl === undefined) return null;

  return (
    <ImagePreview src={photoUrl} alt={`${name} photo`}>
      <Avatar
        src={photoUrl}
        variant="rounded"
        alt={`${name} photo`}
        sx={{
          width: size,
          height: size,
          flexShrink: 0,
          bgcolor: "action.hover",
          ...sx,
        }}
      />
    </ImagePreview>
  );
}
