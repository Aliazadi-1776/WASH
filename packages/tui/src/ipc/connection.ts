import { z } from "zod";
export const safeText = z.string().min(1).max(4096).refine(s => !/[\x00-\x1f\x7f-\x9f]/u.test(s), "Control characters are not allowed.");
export const authSchema = z.enum(["auto", "key", "agent", "password"]);
export const connectionSchema = z.strictObject({
    target: safeText.max(512).refine(s => !s.startsWith("-") && !/\s/u.test(s), "Enter a hostname, user@host, IP address or SSH alias."),
    port: z.number().int().min(1).max(65535).optional(), user: safeText.max(256).optional(), identity: safeText.optional(), config: safeText.optional(), auth: authSchema.optional(), credential:safeText.max(64).optional(),
});
const dimension = z.number().int().min(1).max(1000);
export const createOptionsSchema = connectionSchema.extend({ cols: dimension, rows: dimension }).refine(s => s.cols * s.rows <= 250000, "Terminal is too large.");
export type CreateOptions = z.infer<typeof createOptionsSchema>;
