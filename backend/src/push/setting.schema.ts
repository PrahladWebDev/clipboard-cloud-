import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type SettingDocument = Setting & Document;

/** Values the server makes once and has to keep, such as its push keys. */
@Schema()
export class Setting {
  @Prop({ required: true, unique: true })
  name: string;

  @Prop({ required: true })
  value: string;
}

export const SettingSchema = SchemaFactory.createForClass(Setting);
