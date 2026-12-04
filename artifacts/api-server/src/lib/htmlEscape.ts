/**
 * @purpose The one HTML escaper for text a person typed that the API places in HTML it renders (OG pages, emails).
 * @subsystem security
 */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * The HTML body of a mail whose sender wrote none: its text, escaped, with its
 * line breaks kept. Text can quote what someone else typed (a copyright notice
 * or counter-notice), which must reach the recipient as words, never markup.
 */
export function textAsHtml(text: string): string {
  return `<div style="white-space:pre-wrap">${escapeHtml(text)}</div>`;
}
