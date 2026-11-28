-- 2026-11-29: application guides (before_apply, cv_tips, visa_warning) for the 12 countries that had none.
-- Applied to production via Supabase on 2026-11-29. Idempotent: skips any country/section that already exists.
-- Sources: official sites (immi.homeaffairs.gov.au, enterprise.gov.ie, identita.gov.mt, ind.nl, immigration.govt.nz, gov.pl, csgb.gov.tr, lmra.gov.bh) and 2026 Kenyan/Gulf news (labour agreements, Kuwait domestic-worker suspension, NEA training).
insert into country_guides (id, country_id, section, content)
select gen_random_uuid()::text, v.cid, v.sec, v.txt from (values
((select id from countries where code='qatar'), 'before_apply', $g$• Work visas are employer-sponsored: you need a written job offer from a Qatari employer before anything else.
• Qatar requires a medical check and biometrics (fingerprints, photo) for work visa holders. Where a Qatar Visa Center serves your country, this is done before you travel — follow the appointment your employer or the QVC portal gives you.
• In-demand sectors: hospitality, security, construction, healthcare, drivers, facilities management.
• Kenya requires Gulf-bound workers recruited through agencies to complete NEA pre-departure training before travel (shorter for skilled workers, longer for domestic workers).
• Read the contract before you fly: salary, hours, rest day, accommodation, food allowance and who pays the return ticket.$g$),
((select id from countries where code='qatar'), 'cv_tips', $g$• 1–2 pages, clear headings, and a professional passport-style photo is common for Gulf employers.
• Put your nationality, date of birth, passport availability and the exact role you want at the top.
• List certificates that Gulf employers ask for: driving licence (with years held), first aid, food hygiene, security or trade certificates.
• Show Gulf or hotel/large-company experience first if you have it.$g$),
((select id from countries where code='qatar'), 'visa_warning', $g$• Your employer pays for your visa and recruitment — Qatari law forbids charging workers recruitment fees.
• Never hand over money for a "visa slot" or to "secure" a job; never travel on a visit visa to look for work.
• Your passport is yours: employers may not keep it.
• Before paying any agent, check their licence on the National Employment Authority (NEA) register — and verify it on WorkAbroad Hub's agency check.
• Official info: Qatar Ministry of Labour (mol.gov.qa) and the Kenya Embassy in Doha.$g$),
((select id from countries where code='saudi-arabia'), 'before_apply', $g$• Saudi work visas are employer-sponsored: the employer requests your visa; you then complete medical tests and visa stamping in Kenya.
• Skilled workers (e.g. technicians, electricians, engineers, healthcare) may need Saudi "Professional Verification" of their qualifications before the work visa — ask your employer which test or verification applies to your job.
• Domestic worker contracts are created through Saudi Arabia's Musaned system; make sure you receive a copy.
• Kenya and Saudi Arabia signed a labour agreement in 2026 covering recruitment and worker protection.
• Kenya requires Gulf-bound workers recruited through agencies to complete NEA pre-departure training before travel (shorter for skilled workers, longer for domestic workers).$g$),
((select id from countries where code='saudi-arabia'), 'cv_tips', $g$• 1–2 pages with a passport-style photo; include nationality, age and passport status.
• For trades, list each certificate (NITA, KNEC, driving class) and years of hands-on experience — Saudi verification checks these.
• Healthcare: include your Kenyan licence number and registration body.
• Keep job titles simple and match the title on your certificates.$g$),
((select id from countries where code='saudi-arabia'), 'visa_warning', $g$• Legitimate Saudi employers request and pay for your work visa; be wary of anyone asking you to pay "visa fees" to an individual.
• Your contract should be in a language you understand; keep a copy and a photo of it on your phone.
• Never travel on a visit or Umrah visa to work.
• Before paying any agent, check their licence on the National Employment Authority (NEA) register — and verify it on WorkAbroad Hub's agency check.
• Kenya Embassy in Riyadh and the Consulate in Jeddah assist Kenyans in distress.$g$),
((select id from countries where code='kuwait'), 'before_apply', $g$• Kuwaiti work visas need a Kuwaiti employer sponsor; there is no visa on arrival for Kenyans.
• In 2026 Kuwait suspended recruitment of Kenyan DOMESTIC workers; the Kenyan Embassy says other job categories are not affected. Treat any "house help" offer to Kuwait with extreme caution.
• Expect a medical examination and documents checks as part of the visa process; your employer will tell you which approved centre to use.
• Kenya requires Gulf-bound workers recruited through agencies to complete NEA pre-departure training before travel (shorter for skilled workers, longer for domestic workers).$g$),
((select id from countries where code='kuwait'), 'cv_tips', $g$• 1–2 pages with a photo; nationality and passport details near the top.
• Kuwaiti employers value proven experience in the same role — list employer names, dates and duties clearly.
• Drivers: state licence class and years of driving; hospitality: name the hotels/restaurants.$g$),
((select id from countries where code='kuwait'), 'visa_warning', $g$• Domestic-worker jobs to Kuwait for Kenyans were suspended in 2026 — offers for these roles are a red flag.
• Never pay for a "Kuwait visa" through an individual; visas are requested by the employer.
• Your employer may not keep your passport.
• Before paying any agent, check their licence on the National Employment Authority (NEA) register — and verify it on WorkAbroad Hub's agency check.$g$),
((select id from countries where code='oman'), 'before_apply', $g$• Only an Omani-registered employer can sponsor your work visa; the employer gets labour clearance and applies to the Royal Oman Police.
• Oman's work visa is generally for workers aged 21–60 with a confirmed job offer.
• Since early 2026, tourist/express visa holders can no longer switch to a work visa inside Oman — apply from Kenya.
• You will need a passport valid at least 6 months, the signed contract and medical clearance.
• Kenya requires Gulf-bound workers recruited through agencies to complete NEA pre-departure training before travel (shorter for skilled workers, longer for domestic workers).$g$),
((select id from countries where code='oman'), 'cv_tips', $g$• 1–2 pages with a photo, nationality and age.
• Match your job title exactly to the role on the offer — Oman checks that the permit and job title agree.
• List certificates and years of experience for each skill.$g$),
((select id from countries where code='oman'), 'visa_warning', $g$• Oman has warned Kenyans against unofficial recruiters (2026) — use NEA-licensed agencies only.
• Do not travel on a tourist visa expecting to convert it to work — this is no longer allowed.
• Never pay individuals for visas; your employer applies for them.
• Before paying any agent, check their licence on the National Employment Authority (NEA) register — and verify it on WorkAbroad Hub's agency check.$g$),
((select id from countries where code='bahrain'), 'before_apply', $g$• Non-GCC workers need a work permit from Bahrain's Labour Market Regulatory Authority (LMRA), applied for by the employer — get the job offer first.
• The LMRA states workers must never pay any money for the issue of a work permit.
• You can usually change employer after one year of work, following LMRA rules.
• Check permit fees and rules on lmra.gov.bh — they changed in 2026.
• Kenya requires Gulf-bound workers recruited through agencies to complete NEA pre-departure training before travel (shorter for skilled workers, longer for domestic workers).$g$),
((select id from countries where code='bahrain'), 'cv_tips', $g$• 1–2 pages with a photo; nationality and passport status at the top.
• Hospitality and retail are large employers in Bahrain — lead with customer-service experience and languages.
• Include certificates (food safety, first aid, driving) with dates.$g$),
((select id from countries where code='bahrain'), 'visa_warning', $g$• Paying for your own work permit is a red flag — the LMRA says workers must not pay for it.
• An employer holding your passport is unlawful in Bahrain; report it to the LMRA.
• Verify your permit status on the LMRA website after it is issued.
• Before paying any agent, check their licence on the National Employment Authority (NEA) register — and verify it on WorkAbroad Hub's agency check.$g$),
((select id from countries where code='australia'), 'before_apply', $g$• The main employer-sponsored route is the Skills in Demand visa (subclass 482), which replaced the TSS visa. Your employer must be an approved sponsor and nominate your role.
• Many occupations require a positive skills assessment from the relevant Australian assessing body, and you must meet the English test requirement (IELTS or another approved test).
• The visa has streams with minimum salary thresholds that are updated each year — check the current figures on immi.homeaffairs.gov.au.
• Healthcare workers (e.g. nurses) must also register with the Australian regulator (AHPRA) before working.$g$),
((select id from countries where code='australia'), 'cv_tips', $g$• 2–3 pages, no photo, no date of birth or marital status (Australian anti-discrimination norms).
• Start with a short professional summary, then achievements with numbers.
• Use the Australian occupation title (ANZSCO) that matches your nomination.
• Include referees' contact details or "available on request".$g$),
((select id from countries where code='australia'), 'visa_warning', $g$• Apply only through immi.homeaffairs.gov.au (ImmiAccount). Australian migration agents must be registered — check them on the OMARA register.
• It is illegal for an employer to ask you to pay for your sponsorship or nomination.
• Beware "job + visa guaranteed" packages sold for a fee.$g$),
((select id from countries where code='ireland'), 'before_apply', $g$• Main routes: the Critical Skills Employment Permit (for occupations on Ireland's critical skills list) and the General Employment Permit. Both need a job offer from an Irish employer.
• Minimum salaries rose on 1 March 2026: General Employment Permit from about €36,605 a year; Critical Skills from about €40,904 (with a relevant degree). Check enterprise.gov.ie for the current figures for your role.
• Nurses must register with the Nursing and Midwifery Board of Ireland (NMBI) first.
• After getting the permit, you apply for the visa (Kenyans need one) and register with immigration on arrival.$g$),
((select id from countries where code='ireland'), 'cv_tips', $g$• 2 pages, no photo, no date of birth.
• Lead with a profile, then experience with achievements; Irish employers like clear dates and responsibilities.
• Mention eligibility: "Eligible for a Critical Skills Employment Permit" if your role is on the list.$g$),
((select id from countries where code='ireland'), 'visa_warning', $g$• Employment permits are issued by the Department of Enterprise (enterprise.gov.ie) — employers cannot legally charge you for them.
• Irish visas are applied for online via the official Irish immigration service only.
• Be wary of agencies charging large "placement fees" for Irish care jobs.$g$),
((select id from countries where code='malta'), 'before_apply', $g$• Non-EU workers need a Single Permit (work + residence), applied for with your employer through Identità.
• Since January 2026, first-time Single Permit applicants must complete a Pre-Departure Course and hold its certificate; tourism and hospitality jobs also need a Skills Pass.
• Decisions can take several months — plan ahead.
• Check the current checklist and fees on identita.gov.mt.$g$),
((select id from countries where code='malta'), 'cv_tips', $g$• 1–2 pages; English is an official language, so write clearly in English.
• Hospitality and care are common sectors — list relevant training and customer-facing experience.
• Include certificates you can present as originals at your biometrics appointment.$g$),
((select id from countries where code='malta'), 'visa_warning', $g$• All original documents are checked at your biometrics appointment — fake certificates lead to refusal.
• Single Permits are tied to your employer; working for someone else needs a new permit.
• Avoid agents who promise a Malta permit "without a job offer".$g$),
((select id from countries where code='netherlands'), 'before_apply', $g$• The common route is the Highly Skilled Migrant permit. Your employer must be an IND-recognised sponsor — check the public register on ind.nl.
• Salary thresholds for 2026 (gross per month, excluding holiday pay): about €5,942 (30+), €4,357 (under 30), €3,122 for recent graduates within the rules.
• Most lower-paid jobs need a separate work permit (TWV) via the employer and are harder to get.$g$),
((select id from countries where code='netherlands'), 'cv_tips', $g$• 1–2 pages, direct and factual; a photo is optional.
• Show results and responsibilities; Dutch employers value concise, honest CVs.
• Include English level and any Dutch you have.$g$),
((select id from countries where code='netherlands'), 'visa_warning', $g$• If the employer is not on the IND recognised-sponsor register, they usually cannot hire you as a highly skilled migrant.
• The IND (ind.nl) is the only official body — no agent can "guarantee" a Dutch permit.
• Be cautious of farm/warehouse job offers asking for fees upfront.$g$),
((select id from countries where code='new-zealand'), 'before_apply', $g$• The main route is the Accredited Employer Work Visa (AEWV): the employer must be accredited by Immigration New Zealand and pass a job check before you apply.
• Pay must meet the rate approved at the job check; some settings are linked to the immigration median wage (NZD 35/hour from March 2026).
• Many roles need 2 years' relevant experience or a qualification.
• Healthcare and trades may need New Zealand registration.$g$),
((select id from countries where code='new-zealand'), 'cv_tips', $g$• 2–3 pages, no photo, no date of birth.
• Achievements and specific duties; NZ employers value practical experience.
• Use the occupation title that matches the job check.$g$),
((select id from countries where code='new-zealand'), 'visa_warning', $g$• Check the employer is accredited on immigration.govt.nz before you accept.
• It is illegal for employers to charge you a premium for a job in New Zealand.
• Only use licensed immigration advisers (check the IAA register) or apply yourself online.$g$),
((select id from countries where code='poland'), 'before_apply', $g$• Your Polish employer applies for a work permit (usually Type A) at the regional Voivodeship Office.
• With the permit, you apply for a national D visa at the Polish Embassy in Nairobi — appointments are booked on the e-konsulat system only.
• Processing commonly takes several weeks to a few months; for longer stays you later apply for a temporary residence and work permit.
• Common sectors: logistics, warehouses, manufacturing, construction, hospitality.$g$),
((select id from countries where code='poland'), 'cv_tips', $g$• 1–2 pages; a photo is common in Poland.
• Add a GDPR consent line at the bottom (Polish employers expect it).
• List practical skills: forklift, machine operation, driving categories.$g$),
((select id from countries where code='poland'), 'visa_warning', $g$• Book visa appointments only via the official e-konsulat system — people selling "appointment slots" are scams.
• You must have the work permit before applying for a work visa; a tourist visa does not allow work.
• Check that the company is real (Polish company register KRS) before paying anything.$g$),
((select id from countries where code='turkey'), 'before_apply', $g$• Your employer applies for your work permit through Turkey's e-İzin (electronic work permit) system.
• From Kenya, you first apply at the Turkish consulate, which gives a reference number; the employer then completes the application in Türkiye within the required period.
• A first permit is usually tied to one employer and typically valid for one year.$g$),
((select id from countries where code='turkey'), 'cv_tips', $g$• 1–2 pages with a photo.
• Hospitality and tourism are big employers — list languages and guest-facing experience.
• Bring certificates and translations if requested.$g$),
((select id from countries where code='turkey'), 'visa_warning', $g$• Working on a tourist visa or e-visa is illegal in Türkiye.
• The employer, not you, files the permit application — be wary of anyone asking you to pay for the permit.
• Confirm the job and employer before you travel; keep your contract and permit details with you.$g$)
) as v(cid, sec, txt)
where v.cid is not null and not exists (select 1 from country_guides x where x.country_id=v.cid and x.section=v.sec)
;