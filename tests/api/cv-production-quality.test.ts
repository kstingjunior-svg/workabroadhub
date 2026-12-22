// 2026-11-30 — CV production: downloads, placeholders, country conventions, speed.
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { cleanPlaceholders } from "../../server/lib/document-placeholders";
import { countryConventionsBlock, resolveCountryKey } from "../../server/lib/country-cv-conventions";

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "../..", p), "utf8");

describe("guest downloads from the delivery banner (Tony's order 437aaf9e got 401)", () => {
  it("banner sends the download token", () => {
    const b = read("client/src/components/delivery-banner.tsx");
    expect(b).toContain("`/api/services/order/${orderId}/download/pdf${tokenQ}`");
    expect(b).toContain("`/api/services/order/${orderId}/download/docx${tokenQ}`");
    expect(read("client/src/pages/service-order-flow.tsx")).toContain("downloadToken={downloadToken}\n      />");
  });
});

describe("placeholder clean-up", () => {
  it("removes template gaps and tidies lines", () => {
    const { text, removed } = cleanPlaceholders(
      "# Jane\n[Location] · 0700 000 000\n\n## Work Experience\n**[Add employer]**, Waiter, 2019-2022\n* Served guests\n\n## Certifications & Languages\n[Add certifications here]\n\n## Education\nKCSE, School, [Year of Completion]\nDear [Hiring Manager],\nGrew sales by [add number]% in 2023.",
    );
    expect(removed).toBeGreaterThan(4);
    expect(text).not.toMatch(/\[[^\]]*\]/);
    expect(text).toContain("Waiter, 2019-2022");
    expect(text).not.toContain("## Certifications & Languages");
    expect(text).toContain("KCSE, School\n");
    expect(text).toContain("Dear Hiring Manager,");
    expect(text).toContain("Grew sales in 2023.");
  });
  it("leaves clean documents untouched (parents with ### children kept)", () => {
    const good = "# Jane\nNairobi\n\n## Work Experience\n### ABC Hotel\n* Did things\n\n## Skills\nCooking";
    expect(cleanPlaceholders(good)).toEqual({ text: good, removed: 0 });
  });
  it("real-world snippets from delivered documents: gaps removed, real content kept", () => {
    const gaps = ["[Add employer]","[Month, Year]","[City, Country]","[University Name]","[Most Recent Company Name]","[Your Phone Number]","[Skill 4]","[percentage or metric]","[dates to confirm]","[Kenyan licensed recruitment agency]","[No certifications were provided in the input]","[LinkedIn URL (if applicable)]","[Graduation Year]","[strongest achievements or skills]"];
    const real = ["[DB Schenker Careers]","[03/2018 – 09/2024]","[Fluent]","[Class B2]","[Said Mwinyi]","[Kenya School of Government]","[jobs.lu]","[NEMA]"];
    for (const g of gaps) expect(cleanPlaceholders(`Worked at X ${g} today`).text, g).not.toContain(g.slice(1, -1));
    for (const r of real) expect(cleanPlaceholders(`Worked at ${r} today`).text, r).toContain(r.slice(1, -1));
  });
  it("backfill backs up originals before cleaning delivered documents", () => {
    const b = read("server/lib/placeholder-backfill.ts");
    expect(b.indexOf("INSERT INTO document_placeholder_backup")).toBeLessThan(b.indexOf("UPDATE ${t.table} SET"));
    expect(b).toContain('await client.query("BEGIN")');
    expect(read("server/routes.ts")).toContain("runPlaceholderBackfill");
  });
  it("unwraps real content in brackets", () => {
    expect(cleanPlaceholders("LinkedIn: [linkedin.com/in/jane]").text).toBe("LinkedIn: linkedin.com/in/jane");
  });
  it("applied in Write-from-Scratch and CV Revamp; prompts no longer ask for placeholders", () => {
    expect(read("server/services/writeFromScratch/generator.ts")).toContain("cleanPlaceholders(stripAiTells(raw.trim())).text");
    const prompts = read("server/services/writeFromScratch/prompts.ts");
    expect(prompts).not.toMatch(/"\[Add employer\]" (placeholder|if unknown)/);
    expect(prompts).not.toContain(': "[Location]"}');           // old default in the contact line
    expect(prompts).not.toContain('"\\n[Company address]"');
    expect(prompts).not.toContain("Date: [Add date]");
    const so = read("server/service-order-routes.ts");
    expect(so).not.toContain('use "[add number]" so the user can drop in a real figure');
    expect(so).toContain("[placeholders] orderId=");
  });
});

describe("quality model + country conventions", () => {
  it("Write-from-Scratch uses gpt-4o", () => {
    expect(read("server/services/writeFromScratch/generator.ts")).toMatch(/askGPT\(prompt, \{\s*model: "gpt-4o"/);
  });
  it("resolves destinations and emits conventions; nothing for unknown", () => {
    expect(resolveCountryKey("Dubai")).toBe("uae");
    expect(resolveCountryKey("United Kingdom")).toBe("uk");
    expect(resolveCountryKey("Riyadh, KSA")).toBe("saudi-arabia");
    expect(resolveCountryKey("Mars")).toBeNull();
    expect(countryConventionsBlock("UK")).toContain("No photo, no date of birth");
    expect(countryConventionsBlock("Canada")).toContain('"resume"');
    expect(countryConventionsBlock("Qatar")).toContain("Include ONLY the details the candidate provided");
    expect(countryConventionsBlock("Germany")).toContain("CEFR");
    expect(countryConventionsBlock("")).toBe("");
  });
  it("wired into revamp + from-scratch prompts; optional country on the revamp form", () => {
    expect(read("server/service-order-routes.ts")).toContain("countryConventionsBlock(order.target_country, kind)");
    expect(read("server/services/writeFromScratch/prompts.ts")).toContain('countryConventionsBlock(input.targetCountry, "cv")');
    expect(read("client/src/pages/service-order-flow.tsx")).toContain('data-testid="input-target-country-optional"');
  });
});

describe("no blank-template CVs", () => {
  it("CV services refuse to generate without readable CV text", () => {
    const so = read("server/service-order-routes.ts");
    expect(so).toMatch(/config\.needsCv && String\(order\.cv_text \?\? ""\)\.trim\(\)\.length < 150/);
  });
});

describe("revamp speed", () => {
  it("original CV scored during generation; retries run in parallel", () => {
    const so = read("server/service-order-routes.ts");
    expect(so).toContain("const beforeScorePromise");
    expect(so).toContain("const earlyBestScorePromise");
    // 2026-12-22: retries run as parallel rounds (round 1 = MAX_ATTEMPTS - 1 drafts at once).
    expect(so).toContain("await Promise.all(Array.from({ length: n }");
    expect(so).toContain('runRound(MAX_ATTEMPTS - 1, "round 1")');
    expect(so).not.toMatch(/while \(before\.score > 0 && best\.score > 0/);
  });
});
