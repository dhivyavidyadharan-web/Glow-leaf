import { z } from "zod";

/** What Gemini may say. Labels only — it never decides, calculates or writes anything. */
export const ClassifierOutput = z.object({
  intent: z.enum(["yes", "counter", "decline", "unclear", "auto_reply"]),
  fee: z.number().nullable(),
  opt_out: z.boolean(),
  escalation: z.enum(["exclusivity", "ad_reuse", "out_of_brief", "question"]).nullable(),
  confidence: z.number().min(0).max(1),
  /** What the creator says they will deliver, as counts. Null if they did not say. */
  deliverables: z.object({ reels: z.number(), posts: z.number(), stories: z.number() }).nullish(),
  /** One friendly sentence acknowledging what they said. Checked afterwards: no numbers, no promises. */
  ack: z.string().nullish(),
});
export type ClassifierOutput = z.infer<typeof ClassifierOutput>;

export function responseJsonSchema(): Record<string, unknown> {
  const s = z.toJSONSchema(ClassifierOutput) as Record<string, unknown>;
  delete s.$schema;
  return s;
}
