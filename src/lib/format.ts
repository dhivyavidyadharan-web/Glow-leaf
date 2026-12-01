/** ₹ with Indian digit grouping: 10000 → "₹10,000", 120000 → "₹1,20,000". */
export function formatINR(amount: number): string {
  const neg = amount < 0;
  const s = Math.abs(Math.round(amount)).toString();
  let out: string;
  if (s.length <= 3) {
    out = s;
  } else {
    const last3 = s.slice(-3);
    const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
    out = `${rest},${last3}`;
  }
  return `${neg ? "-" : ""}₹${out}`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2027-01-20" → "20 January 2027" */
export function formatDateLong(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
