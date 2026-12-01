/**
 * Mock roster for testing the agent end to end: 12 creators with audience data and a budget per reel
 * (standard_fee = what we offer first, max_fee = the approved ceiling).
 * The creators sit in the same order as the simulated personas, so every scenario is exercised.
 */
export const MOCK_MANAGER = "glowleaf98@gmail.com";

// id, name, email, niche, platform, followers, engagement %, avg reel views, standard fee, max fee
const ROWS: [string, string, string, string, string, number, number, number, number, number][] = [
  ["C001", "Riya Sharma", "riya@example.com", "skincare", "Instagram", 185000, 4.8, 62000, 10000, 14000],
  ["C002", "Arjun Mehta", "arjun@example.com", "beauty", "Instagram", 92000, 5.6, 41000, 8000, 12000],
  ["C003", "Priya Nair", "priya@example.com", "skincare", "YouTube", 240000, 3.9, 88000, 12000, 17000],
  ["C004", "Kabir Singh", "kabir@example.com", "haircare", "Instagram", 65000, 6.2, 33000, 7000, 10000],
  ["C005", "Ananya Iyer", "ananya@example.com", "skincare", "Instagram", 118000, 4.4, 47000, 9000, 13000],
  ["C006", "Dev Patel", "dev@example.com", "wellness", "YouTube", 310000, 3.1, 120000, 14000, 19000],
  ["C007", "Meera Joshi", "meera@example.com", "makeup", "Instagram", 54000, 7.1, 29000, 6000, 9000],
  ["C008", "Rohan Gupta", "rohan@example.com", "skincare", "Instagram", 76000, 5.0, 36000, 8000, 11500],
  ["C009", "Sneha Rao", "sneha@example.com", "beauty", "Instagram", 143000, 4.2, 58000, 11000, 15500],
  ["C010", "Vikram Desai", "vikram@example.com", "wellness", "YouTube", 98000, 3.8, 44000, 9500, 13000],
  ["C011", "Isha Kapoor", "isha@example.com", "skincare", "Instagram", 205000, 4.6, 79000, 13000, 18000],
  ["C012", "Nikhil Shah", "nikhil@example.com", "haircare", "Instagram", 87000, 5.3, 39000, 8500, 12000],
];

export function mockCreators() {
  return ROWS.map(([creator_id, name, email, niche, platform, followers, engagement_rate, avg_reel_views, standard_fee, max_fee]) => ({
    creator_id,
    name,
    email,
    niche,
    platform,
    followers,
    engagement_rate,
    avg_reel_views,
    standard_fee,
    max_fee,
  }));
}

export function mockInvitations() {
  return ROWS.map((r, i) => ({
    invite_id: `INV-${String(i + 1).padStart(3, "0")}`,
    creator_id: r[0],
    campaign: "Monsoon Glow Serum launch",
    deliverables: "1 Instagram Reel + 2 Stories",
    post_deadline: "2027-01-20",
    manager_email: MOCK_MANAGER,
  }));
}

export const buildMock = () => ({ creators: mockCreators(), invitations: mockInvitations() });

/** The sample campaign for the dashboard: a very basic sheet (names, emails, a few optional extras) and the campaign set up on screen. */
export function sampleCampaign(today = new Date()) {
  const goLive = new Date(today.getTime() + 10 * 86_400_000).toISOString().slice(0, 10);
  return {
    creators: mockCreators().map(({ name, email, niche, platform, followers, engagement_rate, max_fee }) => ({ name, email, niche, platform, followers, engagement_rate, rate: max_fee })),
    campaign: { name: "Monsoon Glow Serum launch", go_live: goLive, budget: 150000, reels: 1, posts: 1, stories: 0, manager_email: MOCK_MANAGER },
  };
}
