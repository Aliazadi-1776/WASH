import {z} from 'zod';
import {connectionSchema} from '../ipc/connection.js';
const id=z.number().int().min(1).max(0xffff_ffff),text=z.string().max(16384),path=z.string().min(1).max(4096).refine(s=>!s.includes('\0'));
export const fileKind=z.enum(['file','directory','symlink','other']);
export const entrySchema=z.strictObject({id,name:text,editable_name:z.string().nullable(),kind:fileKind,size:z.string().regex(/^\d+$/u),modified:z.number().int().nonnegative().nullable(),permissions:z.number().int().nonnegative().nullable()});
export type FileEntry=z.infer<typeof entrySchema>;
const metadata=z.strictObject({kind:fileKind,size:z.string(),modified:z.number().int().nullable(),permissions:z.number().int().nullable()});
export const requestSchema=z.discriminatedUnion('action',[
 z.strictObject({action:z.literal('connect'),connection:connectionSchema.omit({credential:true}),credential:z.string().max(64).optional()}),
 z.strictObject({action:z.literal('disconnect'),context:id}),
 z.strictObject({action:z.literal('list'),panel:z.number().int().min(0).max(1),context:id.optional(),directory:id.optional(),path:path.optional(),snapshot:id.optional(),offset:z.number().int().nonnegative().optional()}),
 z.strictObject({action:z.literal('metadata'),entry:id}),
 z.strictObject({action:z.literal('mkdir'),directory:id,name:path}),
 z.strictObject({action:z.literal('rename'),entry:id,name:path}),
 z.strictObject({action:z.literal('delete'),entries:z.array(id).min(1).max(200),recursive:z.boolean().optional(),confirmed:z.boolean().optional()}),
 z.strictObject({action:z.literal('enqueue'),entries:z.array(id).min(1).max(200),destination:id,preserve:z.boolean().optional()}),
 z.strictObject({action:z.literal('resolve'),transfer:id,decision:z.enum(['overwrite','skip','rename']),name:path.optional()}),
 z.strictObject({action:z.literal('cancel'),transfer:id}),z.strictObject({action:z.literal('retry'),transfer:id}),
 z.strictObject({action:z.literal('clear')}),
 z.strictObject({action:z.literal('auth_reply'),prompt:id,answer:z.string().max(1023).nullable()}),
]);
export type FileRequest=z.infer<typeof requestSchema>;
export const jobSchema=z.strictObject({id,source:text,destination:text,context:id,state:z.enum(['queued','preparing','waiting','transferring','verifying','cancelling','completed','failed','cancelled','skipped']),total:z.string().nullable(),transferred:z.string(),error:z.strictObject({code:z.string(),message:text}).nullable(),partial:text.nullable(),started:z.number().nullable(),ended:z.number().nullable(),warnings:z.array(text).max(32),warning_count:z.number().int().nonnegative(),can_overwrite:z.boolean()});
export type TransferJob=z.infer<typeof jobSchema>;
export const dataSchema=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('ok')}),z.strictObject({kind:z.literal('opened'),context:id}),
 z.strictObject({kind:z.literal('listing'),panel:z.number().int(),snapshot:id,directory:id,parent:id,home:id,path:text,editable_path:path.nullable(),context:id.nullable(),entries:z.array(entrySchema).max(200),next:z.number().int().nullable(),total:z.number().int().nonnegative()}),
 z.strictObject({kind:z.literal('metadata'),path:text,metadata}),
 z.strictObject({kind:z.literal('mutation'),completed:z.number().int().nonnegative(),failed:z.array(z.strictObject({path:text,code:z.string(),message:text})).max(32),remaining_errors:z.number().int().nonnegative()}),
 z.strictObject({kind:z.literal('enqueued'),ids:z.array(id).max(200)}),
 z.strictObject({kind:z.literal('cleared'),ids:z.array(id).max(200)}),
]);
export type FileData=z.infer<typeof dataSchema>;
export const eventSchema=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('connected'),context:id,home:id}),
 z.strictObject({kind:z.literal('disconnected'),context:id,code:z.string(),message:text}),
 z.strictObject({kind:z.literal('auth'),context:id,prompt:id,text,input:z.enum(['secret','confirm'])}),
 z.strictObject({kind:z.literal('auth_closed'),prompt:id}),
 z.strictObject({kind:z.literal('transfer'),job:jobSchema}),
 z.strictObject({kind:z.literal('notice'),context:id,message:text}),
]);
export type FileEvent=z.infer<typeof eventSchema>;
export type Listing=Extract<FileData,{kind:'listing'}>;
