/**
 * @purpose The address a Connect was refused for because it is connected to a different Overhype.me account (Issue #2069): the server hands it to this browser in a short-lived readable cookie, never the page address, and Profile names it once in the refusal and clears it.
 * @subsystem accounts-auth
 */
const COOKIE = "oh_link_refused";

/** Reads the refused address, if the server left one, and clears it so it is shown once. */
export function takeLinkRefusedAddress(doc: Pick<Document, "cookie"> = document): string | null {
  const entry = doc.cookie.split(";").map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`));
  if (!entry) return null;
  doc.cookie = `${COOKIE}=; Max-Age=0; Path=/; Secure; SameSite=None`;
  let value: string;
  try {
    value = decodeURIComponent(entry.slice(COOKIE.length + 1)).trim();
  } catch {
    return null;
  }
  return value.length > 0 && value.length <= 320 ? value : null;
}

/** Profile's words for a Connect refused because the account is connected elsewhere. */
export function connectedElsewhereMessage(address: string | null): string {
  return address
    ? `${address} is connected to a different Overhype.me account, so it can't be connected here. Connect again and choose a different account.`
    : "That account is connected to a different Overhype.me account, so it can't be connected here.";
}
