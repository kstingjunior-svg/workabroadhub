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

  it("cleanup: sample-job pages are deleted and their old URLs redirect", () => {
    for (const p of ["client/src/pages/tools/visa-sponsorship-jobs.tsx", "client/src/pages/apply.tsx", "client/src/pages/bulk-apply.tsx",
      "client/src/components/dashboard-visa-jobs-locked.tsx", "client/src/components/dashboard-best-match.tsx"]) {
      expect(fs.existsSync(path.join(ROOT, p)), p).toBe(false);
    }
    const app = read("client/src/App.tsx");
    expect(app).toMatch(/path="\/bulk-apply">\{\(\) => <RedirectToDestinations \/>\}/);
    expect(app).toMatch(/path="\/apply\/:jobId">\{\(\) => <RedirectToDestinations \/>\}/);
    expect(read("client/src/pages/dashboard.tsx")).not.toContain("<DashboardBestMatch");
    expect(read("client/src/pages/my-account.tsx")).not.toContain('"/bulk-apply"');
    // Server sample catalogue + Job Match (built on it) are gone too.
    for (const p of ["server/visa-jobs-routes.ts", "server/services/jobMatchEmbeddings.ts", "client/src/pages/tools/job-match.tsx"]) {
      expect(fs.existsSync(path.join(ROOT, p)), p).toBe(false);
    }
    const routes = read("server/routes.ts");
    expect(routes).not.toContain('import("./visa-jobs-routes")');
    expect(routes).not.toContain('"/api/jobs/match-my-cv"');
    expect(app).toMatch(/path="\/tools\/job-match">\{\(\) => <RedirectToDestinations \/>\}/);
    // No refund-callback promise left anywhere (nothing sold qualifies for it).
    for (const p of ["client/src/pages/services.tsx", "client/src/pages/verify-us.tsx", "client/src/pages/guides/guide-page.tsx", "server/ai/nanjila.ts", "server/ai/system-catalogue.ts"]) {
      expect(read(p), p).not.toMatch(/callback guarantee/i);
    }
    // The live Auto-Apply tool still uses the bulk-apply API — it must stay.
    expect(read("server/routes.ts")).toContain('"/api/bulk-apply/generate"');
  });
});
