/**
 * 2026-12-06 — live "people browsing now" count: HTTP fallback.
 * Visitors who can't hold the /ws/presence-count WebSocket ping
 * /api/public/presence instead. They must be counted exactly once, and a
 * visitor on both channels must never be double-counted.
 */
import { describe, it, expect } from "vitest";
import {
  attachVisitor,
  detachVisitor,
  touchHttpVisitor,
  getVisitorCount,
} from "../../server/lib/presence";

describe("presence HTTP fallback", () => {
  it("counts an HTTP-only visitor once, however often they ping", () => {
    const before = getVisitorCount();
    touchHttpVisitor("http-only-visitor-aaaa");
    touchHttpVisitor("http-only-visitor-aaaa");
    touchHttpVisitor("http-only-visitor-aaaa");
    expect(getVisitorCount()).toBe(before + 1);
  });

  it("does not double-count a visitor on both WebSocket and HTTP", () => {
    const before = getVisitorCount();
    attachVisitor("both-channels-bbbb");
    touchHttpVisitor("both-channels-bbbb");
    expect(getVisitorCount()).toBe(before + 1);
    detachVisitor("both-channels-bbbb");
    // Still counted via the recent HTTP ping until it expires.
    expect(getVisitorCount()).toBe(before + 1);
  });

  it("WebSocket-only visitors are still counted per browser, not per tab", () => {
    const before = getVisitorCount();
    attachVisitor("ws-tabs-cccc");
    attachVisitor("ws-tabs-cccc");
    expect(getVisitorCount()).toBe(before + 1);
    detachVisitor("ws-tabs-cccc");
    detachVisitor("ws-tabs-cccc");
    expect(getVisitorCount()).toBe(before);
  });
});
