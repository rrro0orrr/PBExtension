import type { Response } from "@paperback/types";

export function isCloudflareChallenge(response: Response, body = ""): boolean {
  return (
    Object.entries(response.headers ?? {}).some(
      ([name, value]) => name.toLowerCase() === "cf-mitigated" && value.trim() === "challenge",
    ) || /<title>\s*(?:Just a moment|Attention Required)|\b_cf_chl_opt\b/i.test(body)
  );
}
