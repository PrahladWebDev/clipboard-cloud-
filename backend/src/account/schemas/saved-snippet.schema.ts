import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type SavedSnippetDocument = SavedSnippet & Document;

@Schema({ timestamps: true })
export class SavedSnippet {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  owner: Types.ObjectId;

  @Prop({ required: true, enum: ['text', 'url', 'image', 'file'] })
  type: string;

  @Prop({ required: true })
  content: string;

  @Prop()
  fileName?: string;

  /** Only on snippets saved by older versions; those files are gone after a day. */
  @Prop()
  fileUrl?: string;

  /** The account's own copy of a file. */
  @Prop()
  savedName?: string;

  @Prop({ default: 0 })
  size: number;

  @Prop()
  mimeType?: string;

  @Prop({ default: false })
  encrypted: boolean;

  @Prop()
  description?: string;

  @Prop({ default: '' })
  folder: string;

  @Prop({ type: [String], default: [] })
  tags: string[];
}

export const SavedSnippetSchema = SchemaFactory.createForClass(SavedSnippet);
SavedSnippetSchema.index({ owner: 1, createdAt: -1 });
