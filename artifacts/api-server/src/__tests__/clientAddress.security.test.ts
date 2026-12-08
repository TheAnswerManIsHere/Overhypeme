/**
 * Issue #1715: which address a per-address limit counts. The Cloudflare header
 * is believed only when the connecting peer is a Cloudflare address, or on a
 * direct local request; otherwise the peer the platform appended is used.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Request } from "express";
import { clientAddress, connectingPeer } from "../lib/clientAddress.js";

function req(headers: Record<string, string>, socket = "10.0.0.5"): Request {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return { headers: lower, socket: { remoteAddress: socket } } as unknown as Request;
}

describe("clientAddress (Issue #1715)", () => {
  it("believes CF-Connecting-IP when the peer is a Cloudflare IPv4 address", () => {
    assert.equal(clientAddress(req({ "x-forwarded-for": "162.158.1.2", "cf-connecting-ip": "198.51.100.1" })), "198.51.100.1");
  });

  it("believes it when the peer is a Cloudflare IPv6 address", () => {
    assert.equal(clientAddress(req({ "x-forwarded-for": "2606:4700:10::1", "cf-connecting-ip": "2001:db8::7" })), "2001:db8::7");
  });

  it("ignores it when the peer is not Cloudflare, and counts the peer", () => {
    assert.equal(clientAddress(req({ "x-forwarded-for": "192.0.2.10", "cf-connecting-ip": "198.51.100.1" })), "192.0.2.10");
  });

  it("reads the peer from the right, past the platform's internal and Google front-end hops", () => {
    const r = req({ "x-forwarded-for": "6.6.6.6, 192.0.2.10, 35.191.4.4, 10.2.3.4", "cf-connecting-ip": "6.6.6.6" });
    assert.equal(connectingPeer(r), "192.0.2.10");
    assert.equal(clientAddress(r), "192.0.2.10");
  });

  // Google's load balancer appends CLIENT_IP, then its own forwarding-rule
  // address, then any front-end and backend hops (PR #1740, round 1).
  it("through Cloudflare on Google's documented chain, steps over the forwarding rule and counts the visitor", () => {
    for (const lb of ["34.111.179.208", "34.117.33.233"]) {
      for (const tail of ["", ", 35.191.4.4, 10.0.0.9"]) {
        const r = req({ "x-forwarded-for": `198.51.100.9, 173.245.48.5, ${lb}${tail}`, "cf-connecting-ip": "198.51.100.9" });
        assert.equal(connectingPeer(r), "173.245.48.5", `${lb}${tail}`);
        assert.equal(clientAddress(r), "198.51.100.9", `${lb}${tail}`);
      }
    }
  });

  it("two visitors through Cloudflare on that chain are counted apart", () => {
    const a = clientAddress(req({ "x-forwarded-for": "173.245.48.5, 34.111.179.208, 35.191.4.4", "cf-connecting-ip": "198.51.100.10" }));
    const b = clientAddress(req({ "x-forwarded-for": "173.245.48.5, 34.111.179.208, 35.191.4.4", "cf-connecting-ip": "198.51.100.11" }));
    assert.notEqual(a, b);
  });

  it("around Cloudflare on that chain, the caller's connecting address is counted, whatever they write", () => {
    for (const tail of ["", ", 35.191.4.4, 10.0.0.9"]) {
      const r = req({ "x-forwarded-for": `173.245.48.5, 192.0.2.10, 34.117.33.233${tail}`, "cf-connecting-ip": "198.51.100.1" });
      assert.equal(clientAddress(r), "192.0.2.10", tail);
    }
  });

  it("a public non-Cloudflare caller is never stepped over, even one on Google's address space", () => {
    // 34.117.33.234 is next to a forwarding rule but is not one: the list is exact.
    const r = req({ "x-forwarded-for": "173.245.48.5, 34.117.33.234, 34.117.33.233", "cf-connecting-ip": "198.51.100.1" });
    assert.equal(clientAddress(r), "34.117.33.234");
  });

  it("a chain shorter than Google's reads as the platform's address, never as the caller's text", () => {
    // No client entry before the forwarding rule: nothing to the left is trusted.
    assert.equal(connectingPeer(req({ "x-forwarded-for": "34.111.179.208, 10.0.0.9" }, "10.0.0.2")), "10.0.0.2");
  });

  it("a Cloudflare address the caller wrote to the left of their own is not the peer", () => {
    assert.equal(clientAddress(req({ "x-forwarded-for": "173.245.48.5, 192.0.2.10", "cf-connecting-ip": "198.51.100.1" })), "192.0.2.10");
  });

  it("stops at a malformed entry rather than reading the caller's text beyond it", () => {
    assert.equal(connectingPeer(req({ "x-forwarded-for": "173.245.48.5, nonsense, 10.0.0.1" }, "10.0.0.2")), "10.0.0.2");
  });

  it("unwraps an IPv4-mapped peer", () => {
    assert.equal(clientAddress(req({ "x-forwarded-for": "::ffff:173.245.48.9", "cf-connecting-ip": "198.51.100.3" })), "198.51.100.3");
  });

  it("ignores a CF-Connecting-IP that is not an address", () => {
    assert.equal(clientAddress(req({ "x-forwarded-for": "173.245.48.9", "cf-connecting-ip": "not-an-ip" })), "173.245.48.9");
  });

  it("believes the header on a direct local request (tests, a local server)", () => {
    assert.equal(clientAddress(req({ "cf-connecting-ip": "198.51.100.4" }, "::ffff:127.0.0.1")), "198.51.100.4");
    assert.equal(clientAddress(req({ "cf-connecting-ip": "198.51.100.4" }, "::1")), "198.51.100.4");
  });

  it("does not treat a forwarded request as local, whatever its socket", () => {
    assert.equal(clientAddress(req({ "x-forwarded-for": "192.0.2.11", "cf-connecting-ip": "198.51.100.4" }, "127.0.0.1")), "192.0.2.11");
  });

  it("with no header at all, the peer is the address", () => {
    assert.equal(clientAddress(req({ "x-forwarded-for": "192.0.2.12" })), "192.0.2.12");
    assert.equal(clientAddress(req({}, "::ffff:127.0.0.1")), "127.0.0.1");
  });

  it("answers unknown when nothing gives an address", () => {
    assert.equal(clientAddress({ headers: {}, socket: {} } as unknown as Request), "unknown");
  });
});
