/** Whether a parsed document is a GitHub Actions workflow. */
export function detectTemplate(data: unknown): boolean {
  if (typeof data !== "object" || data === null) return false;
  const obj = data as Record<string, unknown>;

  // GitHub Actions workflows have `on:` + `jobs:` keys
  if (obj.on !== undefined && obj.jobs !== undefined) return true;

  // Check for job-like entries with runs-on
  for (const value of Object.values(obj)) {
    if (typeof value === "object" && value !== null) {
      const entry = value as Record<string, unknown>;
      if (entry["runs-on"] !== undefined || entry.steps !== undefined) {
        return true;
      }
    }
  }

  return false;
}
