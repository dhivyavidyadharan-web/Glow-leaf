import { z } from "zod";

/** What Gemini may say. Labels only — it never decides, calculates or writes anything. */
export const ClassifierOutput = z.object({
  intent: z.enum(["yes", "counter", "decline", "unclear", "auto_reply"]),
  fee: z.number().nullable(),
  opt_out: z.boolean(),
  escalation: z.enum(["exclusivity", "ad_reuse", "out_of_brief", "question"]).nullable(),
  confidence: z.number().min(0).max(1),
});
export type ClassifierOutput = z.infer<typeof ClassifierOutput>;

export function responseJsonSchema(): Record<string, unknown> {
  const s = z.toJSONSchema(ClassifierOutput) as Record<string, unknown>;
  delete s.$schema;
  return s;
}
