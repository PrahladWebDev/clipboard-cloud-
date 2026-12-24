import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export type ClipboardItemType = 'text' | 'url' | 'image' | 'file';

// Browsers cap text at 500 KB; encrypting it adds about a third.
export const MAX_CONTENT = 700_000;
const TOO_LARGE = { message: 'That text is too long (500 KB at most). Send it as a file instead.' };

export class PushClipboardItemDto {
  @IsIn(['text', 'url', 'image', 'file'])
  type: ClipboardItemType;

  /** The text or link. Ignored for images and files. */
  @IsString()
  @MaxLength(MAX_CONTENT, TOO_LARGE)
  content: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  fileName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  fileUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  mimeType?: string;

  @IsOptional()
  @IsBoolean()
  encrypted?: boolean;

  /** Disappears for everyone once one device has opened it. Text and links only. */
  @IsOptional()
  @IsBoolean()
  burn?: boolean;

  /** Optional note shown to every device, e.g. "Wifi password for the office". */
  @IsOptional()
  @IsString()
  @MaxLength(2000, { message: 'The note is too long.' }) // 300 characters, encrypted
  description?: string;
}

export class EditClipboardItemDto {
  @IsIn(['text', 'url'])
  type: 'text' | 'url';

  @IsString()
  @MinLength(1)
  @MaxLength(MAX_CONTENT, TOO_LARGE)
  content: string;
}

export interface ClipboardItem {
  id: string;
  type: ClipboardItemType;
  content: string;
  fileName?: string;
  fileUrl?: string;
  mimeType?: string;
  encrypted?: boolean;
  burn?: boolean;
  deviceLabel?: string;
  description?: string;
  pinned: boolean;
  createdAt: number;
  editedAt?: number;
  /** Which device sent it. Set by the server, never taken from the client. */
  senderId?: string;
}
