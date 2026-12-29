import fs from "node:fs";
import path from "node:path";
import AboutClient from "./AboutClient";

function normalizeProfileUrl(value, prefix) {
  const clean = String(value || "").trim();
  if (!clean) return "";
  if (/^https?:\/\//i.test(clean)) return clean;
  return `${prefix}${clean.replace(/^\/+|\/+$/g, "")}`;
}

function loadContributorsFromCsv() {
  const candidates = [
    path.join(process.cwd(), "data", "contributors.csv"),
    path.join(process.cwd(), "web", "data", "contributors.csv"),
  ];
  const csvPath = candidates.find((p) => fs.existsSync(p));
  if (!csvPath) return [];

  const raw = fs.readFileSync(csvPath, "utf-8");
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length <= 1) return [];

  const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());
  const idxOf = (name) => headers.indexOf(name);

  const nameIdx = idxOf("full_name");
  const usernameIdx = idxOf("showmyskills_username");
  const githubIdx = idxOf("github_id");
  const linkedinIdx = idxOf("linkedin_id");
  const imageIdx = idxOf("image_url");

  const contributors = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(",").map((c) => c.trim());
    const name = nameIdx >= 0 ? cols[nameIdx] || "" : "";
    const rawUsername = usernameIdx >= 0 ? cols[usernameIdx] || "" : "";
    const cleanHandle = rawUsername.replace(/^@+/, "").trim();

    // Everyone must have a ShowMySkills ID to be listed as a contributor.
    if (!name || !cleanHandle) continue;

    const githubId = githubIdx >= 0 ? cols[githubIdx] || "" : "";
    const linkedinId = linkedinIdx >= 0 ? cols[linkedinIdx] || "" : "";
    const imageUrl = imageIdx >= 0 ? cols[imageIdx] || "" : "";

    contributors.push({
      id: cleanHandle,
      name,
      username: cleanHandle,
      portfolioPath: `/@${encodeURIComponent(cleanHandle)}`,
      github: normalizeProfileUrl(githubId, "https://github.com/"),
      linkedin: normalizeProfileUrl(linkedinId, "https://www.linkedin.com/in/"),
      image: imageUrl || null,
    });
  }

  return contributors;
}

export default function AboutPage() {
  const contributors = loadContributorsFromCsv();
  return <AboutClient initialContributors={contributors} />;
}
