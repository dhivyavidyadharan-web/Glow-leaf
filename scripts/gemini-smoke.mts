import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { classifyWithGemini } from "../src/lib/classify/gemini";
import { verifyLabel } from "../src/lib/classify/verify";
for (const t of ["hmm, maybe?", "will see", "Can you also add 2 more reels?"]) {
  const raw = await classifyWithGemini(t, 12000);
  console.log(JSON.stringify(t).padEnd(34), "RAW", JSON.stringify(raw), "=>", JSON.stringify(verifyLabel(raw, t)));
}
