import { z } from "zod";
import { connectionSchema, safeText, authSchema } from "./connection.js";
import type { LayoutNode } from "../workspace/layout.js";
export const profileSchema = connectionSchema.extend({ id: safeText.max(64), name: safeText.max(96), auth: authSchema, group: z.string().max(96).refine(s => !/[\x00-\x1f\x7f-\x9f]/u.test(s)), favorite: z.boolean() });
export type Profile = z.infer<typeof profileSchema>;
const paneId = z.number().int().min(1).max(0xffffffff);
export const layoutNodeSchema: z.ZodType<LayoutNode> = z.lazy(() => z.union([
    z.strictObject({ type: z.literal("pane"), pane: paneId }),
    z.strictObject({ type: z.literal("split"), id: safeText.max(64), axis: z.enum(["vertical", "horizontal"]), ratio: z.number().min(.15).max(.85), first: layoutNodeSchema, second: layoutNodeSchema }),
]));
export const savedLayoutSchema = z.strictObject({ id: safeText.max(64), name: safeText.max(96), focused: paneId, tree: layoutNodeSchema, panes: z.array(z.strictObject({ id: paneId, connection: profileSchema })).min(1).max(4) });
export type SavedLayout = z.infer<typeof savedLayoutSchema>;
export const configSchema = z.strictObject({ version: z.literal(1), profiles: z.array(profileSchema).max(128), layouts: z.array(savedLayoutSchema).max(32) });
export type AppConfig = z.infer<typeof configSchema>;
export const sshEntriesSchema = z.strictObject({ type: z.literal("ssh_entries"), entries: z.array(z.strictObject({ alias: safeText.max(512), config: safeText.optional() })).max(128), warnings: z.array(z.string()).max(256) });
export type SshEntries = z.infer<typeof sshEntriesSchema>;
