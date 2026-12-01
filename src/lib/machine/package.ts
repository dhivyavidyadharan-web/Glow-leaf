/**
 * Deliverable packages. A campaign asks for a package (for example 1 reel + 1 static post). A creator may agree to all of it
 * or only some of it. Fee limits scale with what is being delivered, so doing less can never be paid like doing more.
 */
export type Package = { reels: number; posts: number; stories: number };

/** Relative value of each deliverable. A reel is worth the most; a story the least. */
export const WEIGHTS = { reel: 60, post: 25, story: 7.5 } as const;

export const weight = (p: Package) => p.reels * WEIGHTS.reel + p.posts * WEIGHTS.post + p.stories * WEIGHTS.story;

export const samePkg = (a: Package | null, b: Package | null) => !!a && !!b && a.reels === b.reels && a.posts === b.posts && a.stories === b.stories;

const clampCount = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

/** What a creator offers, limited to what the campaign actually wants. Null if nothing usable. */
export function clampPkg(proposed: Partial<Package>, wanted: Package): Package | null {
  const p: Package = {
    reels: Math.min(clampCount(proposed.reels), wanted.reels),
    posts: Math.min(clampCount(proposed.posts), wanted.posts),
    stories: Math.min(clampCount(proposed.stories), wanted.stories),
  };
  return weight(p) > 0 ? p : null;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "1 Reel + 1 Static post + 2 Stories" (items that are zero are left out). */
export function pkgText(p: Package | null | undefined): string {
  if (!p) return "";
  const parts: string[] = [];
  if (p.reels) parts.push(plural(p.reels, "Reel", "Reels"));
  if (p.posts) parts.push(plural(p.posts, "Static post", "Static posts"));
  if (p.stories) parts.push(plural(p.stories, "Story", "Stories"));
  return parts.join(" + ");
}

const r100 = (n: number) => Math.max(100, Math.round(n / 100) * 100);

/** The opening offer and the approved maximum for the package being discussed, scaled from the full package. */
export function scaledLimits(fees: { standardFee: number; maxFee: number }, pkg: Package | null, wanted: Package | null): { std: number; max: number } {
  if (!pkg || !wanted || weight(wanted) === 0) return { std: fees.standardFee, max: fees.maxFee };
  const scale = Math.min(1, weight(pkg) / weight(wanted));
  if (scale >= 1) return { std: fees.standardFee, max: fees.maxFee };
  const std = r100(fees.standardFee * scale);
  return { std, max: Math.max(std, r100(fees.maxFee * scale)) };
}
