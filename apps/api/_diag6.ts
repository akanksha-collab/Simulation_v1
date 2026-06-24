import { FALLBACK_SYSTEM_PROMPT } from "./src/prompt.js";
import { runResearch } from "./src/anthropic.js";

const content = `Beyond Meat, Inc. Class Action Lawsuit – BYND. A federal securities class action was filed on January 23, 2026 in the U.S. District Court for the Central District of California against Beyond Meat, Inc. (NASDAQ: BYND), alleging violations of the Securities Exchange Act of 1934, Sections 10(b) and 20(a) and Rule 10b-5. Class period February 27, 2025 - November 11, 2025. Investors allege the company failed to disclose that certain long-lived assets were carried above fair value, making a material non-cash impairment highly likely and threatening timely SEC filings. Beyond Meat disclosed an expected material impairment for Q3 starting Oct 24, 2025, later reporting $77.4 million in non-cash impairment charges with loss from operations of $112.3 million. Stock fell 23.06% on Oct 24 and 16.01% on Nov 3. Case: Aljendan v. Beyond Meat, Inc. et al., No. 2:26-cv-00742. Defendants include CEO Ethan Brown and CFO Lubi Kutua. The shareholder alert urges investors to file/join the class action to seek recovery. "Most BYND shareholders never file or join the class action, which means they miss out on potential recovery funds," said Attorney Joseph Levi.`;

const filled = [
  "# Content / Product / Ad / Announcement", content, "",
  "# What I Am Trying To Do", "create engagement, attract people to file the case, take action", "",
  "# What do you want to learn from the audience", "how will they react by reading this", "",
  "# Historical Data (optional)", "(none provided)", "",
  "# Additional Instructions (optional)", "(none provided)",
].join("\n");

const t = Date.now();
const el = () => ((Date.now() - t) / 1000).toFixed(1);
const killer = setTimeout(() => {
  console.log(`[${el()}s] TIMEOUT 220s — runResearch still hangs (fix INSUFFICIENT)`);
  process.exit(2);
}, 220000);

console.log(`[${el()}s] calling updated runResearch() (web_search_20250305) full content…`);
const res = await runResearch(FALLBACK_SYSTEM_PROMPT, filled);
clearTimeout(killer);
console.log(`[${el()}s] DONE searches=${res.searches} usage=${JSON.stringify(res.usage)}`);
console.log("json head:", JSON.stringify(res.json).slice(0, 200));
process.exit(0);
