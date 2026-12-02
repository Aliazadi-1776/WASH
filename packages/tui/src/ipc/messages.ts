import { z } from "zod";
import {createOptionsSchema,safeText} from "./connection.js";
import {profileSchema,configSchema,savedLayoutSchema,sshEntriesSchema} from "./settings.js";

import {requestSchema as fileRequestSchema,dataSchema as fileDataSchema} from "../files/schema.js";

const id = z.number().int().min(1).max(0xffff_ffff);
const dimension=z.number().int().min(1).max(1000);
export {createOptionsSchema} from "./connection.js";
export type {CreateOptions} from "./connection.js";
export const commandSchema = z.union([
  z.strictObject({ type: z.literal("hello"), protocol: z.literal(1) }),
  createOptionsSchema.safeExtend({ type: z.literal("create") }),
  z.strictObject({ type: z.literal("resize"), session: id, cols: dimension, rows: dimension }),
  z.strictObject({ type: z.literal("close"), session: id }),
  z.strictObject({type:z.literal("config_get")}),
  z.strictObject({type:z.literal("profile_save"),profile:profileSchema,password:z.string().min(1).refine(p=>Buffer.byteLength(p)<=1023&&!/[\x00-\x1f\x7f-\x9f]/u.test(p),"Password is too long or contains control characters.").optional(),forget_password:z.boolean().optional()}),
  z.strictObject({type:z.literal("profile_import"),profiles:z.array(profileSchema).max(128)}),
  z.strictObject({type:z.literal("profile_delete"),id:safeText.max(64)}),
  z.strictObject({type:z.literal("layout_save"),layout:savedLayoutSchema}),
  z.strictObject({type:z.literal("layout_delete"),id:safeText.max(64)}),
  z.strictObject({type:z.literal("ssh_import"),path:safeText.optional()}),
  z.strictObject({type:z.literal("files"),request:fileRequestSchema}),
  z.strictObject({ type: z.literal("shutdown") }),
]);
export type Command = z.infer<typeof commandSchema>;

export const responseSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("hello"), protocol: z.literal(1), engineVersion: z.string() }),
  z.strictObject({ type: z.literal("created"), session: id, pid: id.nullable(), state: z.literal("ssh_running") }),
  z.strictObject({type:z.literal("config"),config:configSchema}),
  sshEntriesSchema,
  z.strictObject({type:z.literal("files"),data:fileDataSchema}),
  z.strictObject({ type: z.literal("ok") }),
  z.strictObject({ type: z.literal("error"), code: z.string(), message: z.string() }),
]);
export type Response = z.infer<typeof responseSchema>;

export const eventSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("exit"), code: z.number().int().nonnegative().nullable(), signal: z.string().nullable() }),
  z.strictObject({ type: z.literal("io_error"), code: z.enum(["PTY_READ", "PTY_WRITE"]), message: z.string() }),
]);
export type SessionEvent = z.infer<typeof eventSchema>;
export interface SessionSink {
  created: (session: number) => void;
  data: (bytes: Uint8Array) => void;
  event: (event: SessionEvent) => void;
}
