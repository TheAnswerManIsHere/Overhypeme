/**
 * The caller's address for every per-address limit (Issue #1715).
 *
 * Cloudflare sets `CF-Connecting-IP` to the visitor's address, and that is the
 * value the limits want: behind Cloudflare, the connecting peer is one of
 * Cloudflare's own addresses, shared by many visitors. But the API also
 * answers on Replit's own address without Cloudflare in front
 * (`docs/cloudflare-configuration.md`, *The origin's exposure*), and a caller
 * there can put any value in the header, a new one per request, so no
 * per-address limit would ever fill. So the header is believed only when the
 * peer that reached the platform is a Cloudflare address; otherwise the peer
 * itself is the caller's address.
 *
 * **The peer** is read off `X-Forwarded-For` from the right. The deployment
 * sits behind Google's load balancer, which appends two entries — the address
 * that connected to it, then its own forwarding-rule address — and any hops
 * behind it append theirs after those (Google's *X-Forwarded-For header*
 * documentation: `EXISTING_VALUE, CLIENT_IP, LOAD_BALANCER_IP, GFE_IP,
 * BACKEND_IP`). A caller can only add entries to the left of `CLIENT_IP`. So
 * the walk steps over internal entries (private, loopback, link-local, shared
 * CGNAT space, unique-local IPv6), Google's front-end proxy ranges, and the
 * load balancer's own forwarding-rule addresses (an exact list below, never a
 * range: a caller on Google Cloud connects from a Google address too), and the
 * first remaining entry is the peer. Nothing is skipped by position, so a
 * chain shorter than expected is read as the platform's own address — one
 * shared count, never a caller's text. With no forwarding header at all, the
 * socket's own address is the peer.
 *
 * **A direct local request** — no forwarding header, the socket on loopback —
 * is a process on the same machine (tests, a local dev server). It has no
 * Cloudflare in front and nobody else can reach it, so its header is
 * believed, which is how tests give each request an address of its own. The
 * platform's front end always adds a forwarding header, so no outside request
 * takes this branch (the same reasoning as `devPreviewGate.ts`'s
 * `isDirectLocalRequest`).
 *
 * The `X-Forwarded-For` value is never used whole: its left-hand entries are
 * whatever the caller sent.
 */

import { BlockList, isIP } from "node:net";
import type { Request } from "express";
import { logger } from "./logger";

/**
 * Cloudflare's published ranges, read from `GET
 * https://api.cloudflare.com/client/v4/ips` on 2026-12-08 (etag
 * `38f79d050aa027e3be3865e495dcc9bc`; the same lists as
 * https://www.cloudflare.com/ips/). A range Cloudflare adds later reads as
 * "not Cloudflare": its visitors are then counted by Cloudflare's address
 * rather than their own, and each such request logs the throttled line below,
 * which is how a stale list shows.
 */
export const CLOUDFLARE_IPV4 = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
  "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
  "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
  "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
] as const;
export const CLOUDFLARE_IPV6 = [
  "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32",
  "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
] as const;

/**
 * Addresses the platform's own hops carry, never a caller on the internet:
 * the reserved internal ranges, plus Google's front-end proxy ranges
 * (35.191.0.0/16, 130.211.0.0/22), which Google documents as the source of
 * its load balancers' requests to a backend.
 */
const INTERNAL_IPV4 = [
  "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8",
  "169.254.0.0/16", "100.64.0.0/10", "0.0.0.0/8",
] as const;
const GOOGLE_FRONT_END_IPV4 = ["35.191.0.0/16", "130.211.0.0/22"] as const;
const INTERNAL_IPV6 = ["::1/128", "fc00::/7", "fe80::/10", "::/128"] as const;

function blockList(v4: readonly string[], v6: readonly string[]): BlockList {
  const list = new BlockList();
  for (const cidr of v4) {
    const [net, bits] = cidr.split("/");
    list.addSubnet(net!, Number(bits), "ipv4");
  }
  for (const cidr of v6) {
    const [net, bits] = cidr.split("/");
    list.addSubnet(net!, Number(bits), "ipv6");
  }
  return list;
}

const cloudflare = blockList(CLOUDFLARE_IPV4, CLOUDFLARE_IPV6);
const internal = blockList(INTERNAL_IPV4, INTERNAL_IPV6);
const googleFrontEnd = blockList(GOOGLE_FRONT_END_IPV4, []);

/**
 * The load balancer's own forwarding-rule addresses, the `LOAD_BALANCER_IP`
 * Google appends after the connecting address: `34.111.179.208` is
 * `overhype.me`'s origin (`docs/cloudflare-configuration.md`, the A record),
 * and `34.117.33.233` is `overhypeme.replit.app` (resolved 2026-12-08; it has
 * no IPv6 address). Exact addresses, read 2026-12-08. If Replit moves either,
 * every visitor through it reads as that one address until this list is
 * updated, and the throttled warning below names the entry's class as
 * "public" right where "forwarding-rule" should be.
 */
export const FORWARDING_RULE_ADDRESSES: ReadonlySet<string> = new Set(["34.111.179.208", "34.117.33.233"]);

type EntryClass = "internal" | "google-front-end" | "forwarding-rule" | "cloudflare" | "public" | "malformed";

function classOf(entry: string | null): EntryClass {
  if (entry === null) return "malformed";
  if (inList(internal, entry)) return "internal";
  if (inList(googleFrontEnd, entry)) return "google-front-end";
  if (FORWARDING_RULE_ADDRESSES.has(entry)) return "forwarding-rule";
  if (inList(cloudflare, entry)) return "cloudflare";
  return "public";
}

/**
 * An address in plain form, or null when it is not one: IPv4-mapped IPv6
 * (`::ffff:1.2.3.4`, how Node reports an IPv4 peer on a dual-stack socket) is
 * unwrapped, and a bracketed or port-suffixed form is not accepted.
 */
function normalise(raw: string): string | null {
  const value = raw.trim();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(value);
  const candidate = mapped ? mapped[1]! : value;
  return isIP(candidate) === 0 ? null : candidate;
}

function inList(list: BlockList, address: string): boolean {
  return list.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");
}

function headerValue(req: Request, name: string): string | undefined {
  const raw = req.headers[name];
  if (Array.isArray(raw)) return raw.join(",");
  return typeof raw === "string" ? raw : undefined;
}

/**
 * The address the platform accepted the connection from, as explained above;
 * null when nothing usable is there.
 */
export function connectingPeer(req: Request): string | null {
  const forwarded = headerValue(req, "x-forwarded-for");
  const socket = req.socket?.remoteAddress ? normalise(req.socket.remoteAddress) : null;
  if (forwarded === undefined) return socket;
  const entries = forwarded.split(",").map(normalise);
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    // An entry that is not an address cannot have been written by the
    // platform, so everything from here leftwards is the caller's own text.
    if (entry === null) break;
    const cls = classOf(entry);
    if (cls !== "internal" && cls !== "google-front-end" && cls !== "forwarding-rule") return entry;
  }
  return socket;
}

/** Whether the request was made on this machine, with no proxy in front. */
function isDirectLocal(req: Request, peer: string | null): boolean {
  if (headerValue(req, "x-forwarded-for") !== undefined || headerValue(req, "forwarded") !== undefined) return false;
  return peer !== null && (peer === "::1" || peer.startsWith("127."));
}

const IGNORED_LOG_INTERVAL_MS = 60_000;
let lastIgnoredLogAt = 0;

/**
 * The caller's address for a per-address limit or an address hash: the
 * Cloudflare header when the request came through Cloudflare (or is a direct
 * local one), the connecting peer otherwise, and `"unknown"` when neither
 * gives an address.
 */
export function clientAddress(req: Request): string {
  const peer = connectingPeer(req);
  const header = headerValue(req, "cf-connecting-ip");
  const claimed = header === undefined ? null : normalise(header.split(",")[0]!);
  if (claimed !== null && peer !== null && (inList(cloudflare, peer) || isDirectLocal(req, peer))) {
    return claimed;
  }
  if (header !== undefined && peer !== null && !inList(cloudflare, peer)) {
    // Throttled, and without either address: the line exists to show that
    // header-carrying requests are arriving around Cloudflare (or that the
    // range list above is stale), not who sent them.
    const now = Date.now();
    if (now - lastIgnoredLogAt >= IGNORED_LOG_INTERVAL_MS) {
      lastIgnoredLogAt = now;
      const forwarded = headerValue(req, "x-forwarded-for");
      // Each entry's class, left to right, never an address: enough to tell
      // a caller going around Cloudflare (…, public, forwarding-rule, …) from
      // a chain this module misreads (…, cloudflare, public, …).
      const chain = forwarded === undefined ? [] : forwarded.split(",").map((e) => classOf(normalise(e)));
      logger.warn(
        { chain },
        "[clientAddress] CF-Connecting-IP ignored: the request did not come through a Cloudflare address, so it is counted by its connecting address",
      );
    }
  }
  return peer ?? "unknown";
}
