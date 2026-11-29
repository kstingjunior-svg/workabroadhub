// 2026-11-29 (Tony, option 3): the static sample visa-jobs page is no longer promoted.
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

describe("visa jobs page retired from navigation", () => {
  it("no menu/tool cards or promo links point to it; old URL redirects to Job Destinations", () => {
    for (const p of ["client/src/pages/tools/index.tsx", "client/src/components/landing-toolkit.tsx", "client/src/pages/dashboard.tsx",
      "client/src/pages/visit-visas.tsx", "client/src/pages/tools/ats-cv-checker.tsx", "client/src/pages/tools/cv-templates.tsx",
      "client/src/pages/tools/tool-report.tsx", "client/src/pages/services.tsx", "client/src/pages/blog/posts.ts", "server/ai/system-catalogue.ts",
      "server/nanjila/trust/readiness.ts"]) {
      expect(read(p), p).not.toContain("/tools/visa-sponsorship-jobs");
    }
    const app = read("client/src/App.tsx");
    expect(app).toMatch(/path="\/tools\/visa-sponsorship-jobs">\{\(\) => <RedirectToDestinations \/>\}/);
    expect(app).toContain('window.location.replace("/dashboard#job-destinations")');
    expect(read("client/src/components/dashboard-job-destinations.tsx")).toContain('id="job-destinations"');
  });
});
