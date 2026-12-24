import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname } from 'path';
import { v4 as uuidv4 } from 'uuid';
import type { Response } from 'express';
import { SessionGuard } from '../pairing/session.guard';
import { PairingService } from '../pairing/pairing.service';
import { FilesService, fileTtlHours, fileTtlMs, uploadDir } from './files.service';

// Hard cap per file. 50 MB unless overridden by MAX_FILE_SIZE_MB.
const maxSizeMb = Number(process.env.MAX_FILE_SIZE_MB) || 50;
// Per-IP uploads allowed per minute. Multi-file uploads send one request per
// file, so this must be >= the frontend's MAX_FILES_PER_BATCH.
const uploadRateLimit = Number(process.env.UPLOAD_RATE_LIMIT) || 30;

// Extensions we refuse. This isn't a substitute for a real malware scan, but
// blocks the most obvious abuse of a public, no-login file relay.
const BLOCKED_EXTENSIONS = new Set(['.exe', '.bat', '.cmd', '.sh', '.msi', '.com', '.scr', '.jar', '.app']);

// Shown in the browser; anything else (HTML and SVG above all) only downloads,
// so an uploaded page can never run on this address.
const INLINE_TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.avif': 'image/avif', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg',
};

@Controller('files')
export class FilesController {
  constructor(
    private readonly files: FilesService,
    private readonly pairing: PairingService,
  ) {}

  // The guard runs before the file is written, so strangers can't fill the disk.
  @UseGuards(SessionGuard)
  @Throttle({ default: { limit: uploadRateLimit, ttl: 60_000 } })
  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: uploadDir,
        filename: (_req, file, cb) => {
          const ext = extname(file.originalname).toLowerCase();
          if (BLOCKED_EXTENSIONS.has(ext)) {
            cb(new BadRequestException(`Files ending in ${ext} can't be shared.`), '');
            return;
          }
          cb(null, `${uuidv4()}${/^\.[a-z0-9]{1,12}$/.test(ext) ? ext : ''}`);
        },
      }),
      limits: { fileSize: maxSizeMb * 1024 * 1024 },
    }),
  )
  async upload(@Req() req: any, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('No file uploaded.');
    // Browsers send UTF-8 names, which multer reads as latin1.
    const original = Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 255);
    await this.files.register(file.filename, {
      sessionId: req.session.sessionId,
      original,
      mimeType: file.mimetype,
    });
    return {
      fileName: original,
      mimeType: file.mimetype,
      size: file.size,
      fileUrl: `/api/files/${file.filename}`,
      expiresAt: Date.now() + fileTtlMs,
    };
  }

  private send(res: Response, path: string, original: string, download: boolean) {
    const type = INLINE_TYPES[extname(path).toLowerCase()];
    res.setHeader('Cache-Control', 'private, max-age=3600');
    if (download || !type) return res.download(path, original);
    res.type(type);
    return res.sendFile(path);
  }

  @Get('saved/:name')
  async saved(
    @Param('name') name: string,
    @Query('until') until: string,
    @Query('sig') sig: string,
    @Query('download') download: string,
    @Query('as') as: string,
    @Res() res: Response,
  ) {
    if (!this.files.checkLink(name, until, sig)) throw new ForbiddenException('This link has expired. Reload the page.');
    const path = this.files.savedPath(name);
    if (!path) throw new NotFoundException('File not found.');
    return this.send(res, path, typeof as === 'string' && as ? as : name, download === '1');
  }

  // The address carries the device's token, since <img> can't send headers.
  @Get(':name')
  async download(
    @Param('name') name: string,
    @Query('sessionId') sessionId: string,
    @Query('t') token: string,
    @Query('download') download: string,
    @Res() res: Response,
  ) {
    await this.pairing.authorize(sessionId, token);
    const path = this.files.sharedPath(name);
    const info = path && (await this.files.info(name));
    if (!info) throw new NotFoundException(`File not found. Files are deleted ${fileTtlHours} hours after upload.`);
    if (info.sessionId !== sessionId) throw new ForbiddenException('This file belongs to another session.');
    return this.send(res, path, info.original, download === '1');
  }
}
