import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

const FOLDER = { message: 'A folder name can be at most 40 characters.' };

export class UpdateSnippetDto {
  @IsOptional()
  @IsString()
  @MaxLength(40, FOLDER)
  folder?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10, { message: 'A snippet can have at most 10 tags.' })
  @IsString({ each: true })
  @MaxLength(30, { each: true, message: 'A tag can be at most 30 characters.' })
  tags?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;
}

export class SaveSnippetDto extends UpdateSnippetDto {
  @IsIn(['text', 'url', 'image', 'file'])
  type: 'text' | 'url' | 'image' | 'file';

  @IsString()
  @MaxLength(500_000, { message: 'That text is too long to save (500 KB at most).' })
  content: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  fileName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  fileUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  mimeType?: string;

  /** For files: proof that this device is in the session that shared it. */
  @IsOptional()
  @IsString()
  sessionId?: string;

  @IsOptional()
  @IsString()
  memberToken?: string;
}

export class OpenPersonalDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  deviceLabel?: string;
}
