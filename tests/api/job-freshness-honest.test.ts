// 2026-11-29: visa jobs show REAL dates, never invented "X hours ago" times or random badges.
import { describe, it, expect } from "vitest";
import { withFreshness, realAddedLabel, computeActivityStats } from "../../server/lib/job-freshness";

describe("job freshness is honest", () => {
  it("uses the real createdAt and no badge", () => {
    const created = new Date("2026-05-16T10:00:00Z");
    for (let i = 0; i < 20; i++) {
      const j = withFreshness({ id: `job-${i}`, createdAt: created });
      expect(j.displayPostedAt.getTime()).toBe(created.getTime());
      expect(j.badge).toBeNull();
      expect(j.freshnessLabel).toBe("Added 16 May 2026");
    }
  });
  it("activity counts follow the real dates", () => {
    const old = [{ id: 1, createdAt: new Date("2026-05-16") }].map(withFreshness);
    const s = computeActivityStats(old);
    expect(s.newThisWeek).toBe(0);
    expect(s.newToday).toBe(0);
  });
  it("labels recent jobs plainly", () => {
    const now = new Date("2026-11-29T12:00:00Z");
    expect(realAddedLabel(new Date("2026-11-29T08:00:00Z"), now)).toBe("Added today");
    expect(realAddedLabel(new Date("2026-11-26T08:00:00Z"), now)).toBe("Added 3 days ago");
  });
});
