import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, isValidObjectId } from 'mongoose';
import { SavedSnippet, SavedSnippetDocument } from './schemas/saved-snippet.schema';
import { SaveSnippetDto, UpdateSnippetDto } from './dto';
import { FilesService } from '../files/files.service';
import { PairingService } from '../pairing/pairing.service';

// Files each account may keep, in total.
const maxSavedMb = Number(process.env.MAX_SAVED_MB) || 200;
const MAX_SNIPPETS = 1000;

const cleanTags = (tags?: string[]) =>
  Array.from(new Set((tags || []).map((t) => t.trim().replace(/^#/, '').toLowerCase()).filter(Boolean)));

@Injectable()
export class AccountService {
  constructor(
    @InjectModel(SavedSnippet.name)
    private snippetModel: Model<SavedSnippetDocument>,
    private readonly files: FilesService,
    private readonly pairing: PairingService,
  ) {}

  /** With an address its file can be opened at, or marked as gone. */
  private view(snippet: SavedSnippetDocument) {
    const { owner, savedName, fileUrl, __v, ...rest } = snippet.toObject() as any;
    const isFile = rest.type === 'image' || rest.type === 'file';
    const here = savedName && this.files.savedPath(savedName);
    return {
      ...rest,
      folder: rest.folder || '',
      tags: rest.tags || [],
      fileUrl: isFile && here ? this.files.savedLink(savedName) : undefined,
      missing: isFile && !here,
    };
  }

  async saveSnippet(userId: string, dto: SaveSnippetDto) {
    const owner = new Types.ObjectId(userId);
    if ((await this.snippetModel.countDocuments({ owner })) >= MAX_SNIPPETS) {
      throw new BadRequestException('Your account is full. Delete some snippets first.');
    }
    const isFile = dto.type === 'image' || dto.type === 'file';
    const base = {
      owner, type: dto.type, description: dto.description,
      folder: (dto.folder || '').trim(), tags: cleanTags(dto.tags),
    };
    if (!isFile) {
      if (!dto.content) throw new BadRequestException('There is nothing to save.');
      return this.view(await this.snippetModel.create({ ...base, content: dto.content }));
    }

    await this.pairing.authorize(dto.sessionId, dto.memberToken);
    const shared = await this.files.inSession(dto.fileUrl, dto.sessionId);
    if (!shared) throw new BadRequestException('This file has already been deleted.');
    const [used] = await this.snippetModel.aggregate([{ $match: { owner } }, { $group: { _id: null, total: { $sum: '$size' } } }]);
    if ((used?.total || 0) + (await this.files.sizeOf(shared.name)) > maxSavedMb * 1024 * 1024) {
      throw new BadRequestException(`Saved files can take up ${maxSavedMb} MB in total. Delete some first.`);
    }
    const { savedName, size } = await this.files.keep(shared.name);
    const fileName = dto.fileName || shared.info.original;
    return this.view(
      await this.snippetModel.create({ ...base, content: fileName, fileName, savedName, size, mimeType: dto.mimeType || shared.info.mimeType }),
    );
  }

  async listSnippets(userId: string) {
    const all = await this.snippetModel.find({ owner: new Types.ObjectId(userId) }).sort({ createdAt: -1 }).exec();
    return all.map((s) => this.view(s));
  }

  private async own(userId: string, snippetId: string) {
    const snippet = isValidObjectId(snippetId)
      ? await this.snippetModel.findOne({ _id: snippetId, owner: new Types.ObjectId(userId) })
      : null;
    if (!snippet) throw new NotFoundException('Snippet not found.');
    return snippet;
  }

  async updateSnippet(userId: string, snippetId: string, dto: UpdateSnippetDto) {
    const snippet = await this.own(userId, snippetId);
    if (dto.folder !== undefined) snippet.folder = dto.folder.trim();
    if (dto.tags !== undefined) snippet.tags = cleanTags(dto.tags);
    if (dto.description !== undefined) snippet.description = dto.description.trim();
    await snippet.save();
    return this.view(snippet);
  }

  async deleteSnippet(userId: string, snippetId: string) {
    const snippet = await this.own(userId, snippetId);
    await snippet.deleteOne();
    if (snippet.savedName) await this.files.dropSaved(snippet.savedName);
    return { ok: true };
  }
}
