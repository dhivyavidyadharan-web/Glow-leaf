import type { State } from "@/lib/machine/types";

export const SUMMARY_LINE_RE = /^INV-\d+ \| (CONFIRMED|DECLINED|NO_RESPONSE|ESCALATED) \| (\d+|-)$/;

/** One line per invitation: only CONFIRMED carries a number (integer, no symbols). */
export function buildSummaryLines(rows: { inviteId: string; state: State; agreedFee: number | null }[]): string[] {
  return rows.map((r) => {
    if (r.state === "PENDING" || r.state === "CLARIFYING") throw new Error(`Invitation ${r.inviteId} is still in progress (${r.state})`);
    const fee = r.state === "CONFIRMED" && r.agreedFee !== null ? String(Math.trunc(r.agreedFee)) : "-";
    return `${r.inviteId} | ${r.state} | ${fee}`;
  });
}
