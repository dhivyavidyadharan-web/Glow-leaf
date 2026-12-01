/** Fee parsing and amount detection. Pure; used by the roster parser, the classifier verifier and the outbound guard. */

export type FeeCell =
  | { ok: true; value: number }
  | { ok: false; reason: "format" | "negative" | "zero"; raw: string };

/** A fee cell: a number, or text such as "10,000", "₹15,000", "Rs. 9000", "12000/-", "1,00,000". Whole rupees > 0 only. */
export function parseFeeCell(v: unknown): FeeCell {
  if (typeof v === "number") {
    if (!Number.isFinite(v) || !Number.isInteger(v)) return { ok: false, reason: "format", raw: String(v) };
    if (v < 0) return { ok: false, reason: "negative", raw: String(v) };
    if (v === 0) return { ok: false, reason: "zero", raw: "0" };
    return { ok: true, value: v };
  }
  const raw = String(v ?? "").trim();
  const s = raw
    .replace(/^(₹|rs\.?|inr)\s*/i, "")
    .replace(/\s*(inr|rupees|rs\.?|\/-)$/i, "")
    .replace(/\.0+$/, "")
    .replace(/[,\s]/g, "");
  if (/^-\d+$/.test(s)) return { ok: false, reason: "negative", raw };
  if (/^0+$/.test(s)) return { ok: false, reason: "zero", raw };
  if (!/^\d+$/.test(s)) return { ok: false, reason: "format", raw };
  return { ok: true, value: Number(s) };
}

// number, optional k / lakh multiplier, optional currency marks around it
const AMOUNT_RE = /(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b|lakhs?\b|lacs?\b)?/gi;

/** Every amount-like number in free text: 12k, ₹12,000, Rs 12000, 12000/-, 1.5 lakh. Includes non-fee numbers; callers filter. */
export function extractAmounts(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(AMOUNT_RE)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (!Number.isFinite(n)) continue;
    const unit = (m[2] ?? "").toLowerCase();
    const mult = unit === "k" ? 1_000 : unit.startsWith("lakh") || unit.startsWith("lac") ? 100_000 : 1;
    out.push(Math.round(n * mult));
  }
  return out;
}

/** Remove things that look like numbers but are not fees: dates, times, invite/creator ids. */
export function stripNonFeeNumbers(text: string): string {
  return text
    .replace(/\b(INV|C)-?\d+\b/gi, " ")
    .replace(/\b\d{4}-\d{1,2}-\d{1,2}\b/g, " ")
    .replace(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g, " ")
    .replace(/\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*,?\s+\d{2,4}\b/gi, " ")
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\b/gi, " ");
}

/** Outbound guard (R4): is any amount in this text above the limit? Fails closed on anything number-like above max. */
export function hasAmountAbove(text: string, max: number): boolean {
  return extractAmounts(stripNonFeeNumbers(text)).some((n) => n > max);
}

/** Does `fee` literally appear (in any common notation) in the creator's reply? Used to null hallucinated fees. */
export function appearsInText(fee: number, text: string): boolean {
  return extractAmounts(text).includes(fee);
}
