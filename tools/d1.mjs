// Runs one SQL statement against the survey database, on this computer (default) or on Cloudflare (--remote).

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export function query(sql, { remote = false } = {}) {
  const out = execFileSync(
    join(root, "node_modules", ".bin", "wrangler"),
    ["d1", "execute", "line-survey", remote ? "--remote" : "--local", "--json", "--command", sql],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 },
  );
  const parsed = JSON.parse(out.slice(out.indexOf("[")));
  return parsed[0].results;
}

// Where a survey or label set's file is: /surveys, or /surveys/private for the real ones.
export function surveyFile(id) {
  const priv = join(root, "surveys", "private", `${id}.json`);
  return existsSync(priv) ? priv : join(root, "surveys", `${id}.json`);
}

export function surveyId(raw) {
  if (!/^[a-z0-9_-]{1,40}$/.test(raw || "")) throw new Error(`"${raw}" is not a survey id`);
  return raw;
}
