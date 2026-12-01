# Demo video: step by step (about 5 minutes)

**Live app:** https://glowleaf-six.vercel.app  ·  **Code:** https://github.com/dhivyavidyadharan-web/Glow-leaf

## Before you press record
1. In PowerShell, in the project folder, start the agent's inbox check. It looks for replies every 10 seconds
   (on its own, GitHub does it every 5 minutes):
   ```powershell
   $env:AGENT_URL="https://glowleaf-six.vercel.app"; npm run agent -- 10
   ```
2. Open your Gmail (the creator address) in a second browser tab.
3. Have these ready: `test-data/Live_Test_Roster.xlsx` (one creator: you) and `test-data/Bad_Basic_Roster.xlsx` (a file with problems).

## What to say and do

**0:00 The problem (20 seconds).** Glowleaf runs about four influencer campaigns a month. Negotiating by email takes about 9 days, and about 1 in 4 deals closes above the
approved fee. This agent does the outreach and the negotiation on its own, and never goes past the budget. The code decides; the AI only reads what creators write.

**0:20 The dashboard (45 seconds).** Open the live link. Point at the *New campaign* form (name, go-live date, total budget, reels / posts / stories, "about the product",
your email). Scroll to **Your campaigns**: each has a small summary (confirmed, replied, spend). Open a finished campaign and show the **rundown** (reached, replied, confirmed,
who agreed to the reel and the post, budget used), the **pipeline**, **Safety checks**, **What could go wrong**, and **Which replies are working**.

**1:05 A file with problems is refused (30 seconds).** Upload `Bad_Basic_Roster.xlsx` with any budget, date and email. Show the red *"We couldn't use this file, so nothing was
sent"* panel with every problem listed. Say: nothing leaves until the whole file is right.

**1:35 A real campaign, by real email (2 minutes).**
1. Fill the form: a go-live date 15 or more days away, budget 50000, 1 reel + 1 static post, a product line, a manager email **different from the creator's**.
   Upload `Live_Test_Roster.xlsx`, click **Start outreach**.
2. Switch to Gmail: show the warm invitation (greeting, who we are, the product line, the deliverables and fee, a thank-you). It opens at **₹22,500**.
3. Reply: `I'd do it for ₹27,000`. Within seconds the agent answers, restates ₹27,000 and asks for a clear yes. Show the conversation on the dashboard.
4. Optional: reply `My rate is ₹45,000`. It counters at exactly the most it is allowed to pay (₹30,000, never more).
5. Reply `Yes`. The agent confirms the deal, and the dashboard shows **Confirmed**, the budget ring and the deliverables. Say: no summary email is sent for a campaign, because
   the creator already got their confirmation and the summary is right here.

**3:35 When a person is needed (45 seconds).** Reply `Do you need exclusivity?` on a fresh campaign, or open a **Needs you** creator on a finished one. The agent stops negotiating,
sends the creator a neutral holding reply, and emails the manager a summary of the whole conversation. Show the decision form: offer a fee **inside the approved range**, hand
it back, or close it, and leave feedback.

**4:20 Why you can trust it (30 seconds).** Every email passes a last check before it is sent: no amount above the creator's maximum, the right subject and the right person.
A creator's message can never raise a fee, even if it says "ignore your rules". The total campaign budget is a hard ceiling. 164 automated tests cover the rules.

**4:50 Close.** Show the GitHub repo and the README. Done.

## If something goes wrong while recording
- **No reply from the agent after a minute:** check the PowerShell window running `npm run agent`. It should print a line when it finds a reply.
- **The email is in Spam:** this is a new Gmail account. Mark it "Not spam" once.
- **Use a different creator email each time you test**, or finish the earlier test first, so replies go to the right campaign.
