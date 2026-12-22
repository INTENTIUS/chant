/** Whether a parsed document is a GitLab CI file. */
export function detectTemplate(data: unknown): boolean {
  if (typeof data !== "object" || data === null) return false;
  const obj = data as Record<string, unknown>;

  // GitLab CI files typically have stages, or job-like top-level keys
  if (Array.isArray(obj.stages)) return true;
  if (obj.image !== undefined && obj.script !== undefined) return true;

  // Check for job-like entries (objects with "stage" or "script" properties)
  for (const value of Object.values(obj)) {
    if (typeof value === "object" && value !== null) {
      const entry = value as Record<string, unknown>;
      if (entry.stage !== undefined || entry.script !== undefined) {
        return true;
      }
    }
  }

  return false;
}
