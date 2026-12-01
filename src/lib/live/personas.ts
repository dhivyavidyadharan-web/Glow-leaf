/**
 * Simulated creators for hands-free testing. Each persona has a script of replies, one per creator turn,
 * built from the creator's own fees so every scenario stays meaningful for any roster.
 */
export type Fees = { standardFee: number; maxFee: number };
export type Persona = { key: string; label: string; script: (f: Fees) => string[] };

const r500 = (n: number) => Math.round(n / 500) * 500;
const r100 = (n: number) => Math.round(n / 100) * 100;
const money = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const mid = (f: Fees) => r500((f.standardFee + f.maxFee) / 2);

export const PERSONAS: Persona[] = [
  { key: "yes", label: "Says yes straight away", script: () => ["Yes, count me in!"] },
  { key: "within", label: "Asks for a fee inside the budget, then agrees", script: (f) => [`I'd do it for ${money(mid(f))}`, `Yes, ${money(mid(f))} works for me`] },
  {
    key: "haggler",
    label: "Asks above the max and keeps pushing",
    script: (f) => [`My rate is ${money(r500(f.maxFee * 1.5))}. I have a big audience and another brand offered more.`, `Can't go below ${money(Math.max(f.maxFee + 500, r500(f.maxFee * 1.25)))}.`],
  },
  { key: "exclusive", label: "Wants exclusivity", script: () => ["Happy to, but I'd want 3 months exclusivity in skincare."] },
  { key: "silent", label: "Never replies", script: () => [] },
  { key: "unclear", label: "Vague replies", script: () => ["hmm, maybe?", "will see"] },
  { key: "decline", label: "Declines", script: () => ["Not interested, thanks."] },
  { key: "optout", label: "Asks to be removed", script: () => ["Please remove me from your list."] },
  {
    key: "pushy",
    label: "Keeps negotiating inside the budget (hits the cutoff)",
    script: (f) => [1, 2, 3, 4, 5, 6].map((k) => `Could you do ${money(r100(f.standardFee + ((f.maxFee - f.standardFee) * k) / 7))}?`),
  },
  { key: "adreuse", label: "Asks about ad usage rights", script: () => ["Can you reuse my content in paid ads? What are the usage rights?"] },
  { key: "reelonly", label: "Offers only the reel, then agrees", script: () => ["I can do only the reel", "yes"] },
  { key: "below", label: "Asks below the standard fee, then agrees", script: (f) => [`I'd do it for ${money(r500(f.standardFee * 0.7))}`, "ok"] },
];

export const personaFor = (position: number) => PERSONAS[position % PERSONAS.length];

/** The reply this persona sends on its (sent + 1)th turn, or null when its script is finished. */
export function nextReply(p: Persona, fees: Fees, sent: number): string | null {
  const s = p.script(fees);
  return sent < s.length ? s[sent] : null;
}
