-- Student visa guides for 12 more countries (added 17 Dec 2026).
-- Idempotent: skips a country that already has a student_visas row.
-- Facts checked against official/university sources on 17 Dec 2026; fees that
-- could not be confirmed on an official page say "check the official site".
DO $$
DECLARE
  c jsonb;
  vid varchar;
  i int;
  data jsonb := $json$
[
 {"code":"ireland","name":"Study visa (long stay 'D')","desc":"For courses longer than 3 months at an Irish college on the approved (ILEP) list. You apply online through AVATS, then send your documents to the Embassy of Ireland in Nairobi.",
  "proc":"Apply up to 3 months before travel","valid":"Length of course (residence permit renewed yearly)","fee":"€60 single / €100 multi-entry visa + €300 residence permit (IRP) after arrival","work":"Part-time work allowed on Stamp 2 (check current hours)",
  "reqs":[["academic","Letter of acceptance from an Irish college for a full-time course on the ILEP list"],["financial","Receipt showing your course fees have been paid to the college"],["financial","Proof of immediate access to at least €10,000 for each year of study"],["english","English test results accepted by your college"],["health","Private medical insurance"],["other","Passport valid for at least 12 months and 2 recent photos"]],
  "steps":[["Get a college offer","Apply directly to Irish colleges and accept a full-time offer.","4-12 weeks",null],["Pay your fees","Pay the tuition (or first-year fees) and keep the receipt.","1 week",null],["Apply on AVATS","Fill in the online visa form on AVATS and print the summary sheet.","1 day","Apply no earlier than 3 months before travel."],["Submit to the Embassy in Nairobi","Send your documents and the visa fee to the Embassy of Ireland, Nairobi, as the summary sheet instructs.","Varies","The fee is not refunded if the visa is refused."],["Register on arrival","Register with immigration and get your Irish Residence Permit (IRP, €300).","After arrival",null]],
  "links":[["official","Irish Immigration — long stay study visa","https://www.irishimmigration.ie/coming-to-study-in-ireland/what-are-my-study-visa-options/how-to-apply-for-long-term-study-visa/","How to apply, documents and fees"],["official","Embassy of Ireland, Nairobi — visas","https://www.ireland.ie/en/kenya/nairobi/services/visas/visas-for-ireland/","Where Kenyan applicants send documents"],["university","Education in Ireland","https://www.educationinireland.com/en/","Official guide to courses and colleges"]]},

 {"code":"netherlands","name":"Student residence permit (MVV + VVR)","desc":"Your Dutch university applies to the IND for you after you are admitted. Kenyans get an entry visa (MVV) and the residence permit in one procedure.",
  "proc":"Start at least 3 months before your course","valid":"Length of your programme","fee":"€254 (2026, paid through your university)","work":"Limited part-time work with an employer work permit",
  "reqs":[["academic","Admission to a programme at an IND-recognised university or university of applied sciences"],["financial","Proof of living costs for the first year (amount set by the IND every January)"],["financial","Tuition fee payment or proof you can pay it"],["english","IELTS or TOEFL score required by your programme"],["health","Health insurance; TB test after arrival if your nationality requires it"],["other","Valid passport and passport photo"]],
  "steps":[["Apply for your programme","Apply through Studielink and the university's own process.","4-12 weeks","Deadlines for non-EU students are often early (1 Feb–1 May)."],["Send documents to the university","The university asks for your passport, funds and fee; it applies to the IND for you.","2-4 weeks",null],["IND decision","The IND decides and the university tells you.","Up to 90 days",null],["Collect your MVV","Collect the entry visa at the Dutch embassy that serves Kenya.","1-2 weeks",null],["Arrive and collect your permit","Register with your city and collect your residence permit card.","After arrival",null]],
  "links":[["official","IND — Immigration and Naturalisation Service","https://ind.nl/en","Official residence permit information"],["official","Studielink","https://www.studielink.nl","Where you apply for Dutch programmes"],["university","Study in NL (Nuffic)","https://www.studyinnl.org","Official guide to studying in the Netherlands"]]},

 {"code":"newzealand","name":"Fee Paying Student Visa","desc":"For full-time study at an approved New Zealand education provider. You apply online to Immigration New Zealand (INZ).",
  "proc":"Check INZ for current processing times","valid":"Up to 4 years","fee":"From NZD 750 (check INZ)","work":"Part-time work allowed for eligible courses (check your visa conditions)",
  "reqs":[["academic","Offer of place from an approved New Zealand education provider"],["financial","Tuition paid or proof you can pay it"],["financial","Proof of funds for living costs, as set by INZ"],["english","English test score required by your provider"],["health","Medical and chest X-ray certificates if INZ asks for them"],["other","Police certificate if your stay is longer than 24 months"]],
  "steps":[["Choose a course","Find a course and apply to the provider.","4-8 weeks",null],["Get your offer","Receive your offer of place and pay or arrange tuition.","2-4 weeks",null],["Apply online to INZ","Create an account and apply for the Fee Paying Student Visa.","1 day",null],["Medicals and police check","Complete any health or police checks INZ asks for.","2-4 weeks",null],["Get your visa and travel","INZ decides; you travel once approved.","Varies",null]],
  "links":[["official","Immigration New Zealand — Fee Paying Student Visa","https://www.immigration.govt.nz/visas/fee-paying-student-visa/","Official visa page and fees"],["university","Study with New Zealand","https://www.studywithnewzealand.govt.nz/en","Official government study guide"]]},

 {"code":"luxembourg","name":"Student residence permit (visa D)","desc":"A two-step procedure: you get approval to stay before you travel, then a residence permit after you arrive.",
  "proc":"Apply well before travel; approval needed before entry","valid":"1 year, renewable while studying","fee":"Check guichet.lu","work":"Limited part-time work allowed (check guichet.lu)",
  "reqs":[["academic","Admission to a higher education programme in Luxembourg (e.g. University of Luxembourg)"],["financial","Proof of sufficient funds (bank certificate or a Luxembourg guarantor)"],["health","Health insurance"],["other","Copy of your whole valid passport"]],
  "steps":[["Get admitted","Apply to the University of Luxembourg or another institution.","4-12 weeks",null],["Apply for authorisation to stay","Send your application to the Luxembourg immigration directorate before travel.","Varies","You must be approved before you come."],["Get visa D","Apply for the visa D at the embassy that serves Kenya.","2-4 weeks",null],["Arrive and apply for the permit","Declare your arrival at your commune and apply for the student residence permit.","After arrival",null]],
  "links":[["official","Guichet.lu — students from outside the EU","https://guichet.public.lu/en/citoyens/immigration/plus-3-mois/ressortissant-tiers/etudiant.html","Official procedure and documents"],["university","University of Luxembourg","https://www.uni.lu","The country's public university"]]},

 {"code":"malta","name":"Study visa + student residence permit","desc":"For full-time study at a licensed Maltese institution. You get a national study visa, then a residence permit from Identità.",
  "proc":"Allow 1-2 months","valid":"Length of course, renewed yearly","fee":"Check Identità (fees are changing for 2027)","work":"Part-time work only with a permit",
  "reqs":[["academic","Acceptance letter from a licensed Maltese institution"],["financial","Proof of funds for tuition and living costs"],["health","Health insurance valid in Malta"],["other","Proof of accommodation and a valid passport"]],
  "steps":[["Get admitted","Apply to the University of Malta or another licensed institution.","4-8 weeks",null],["Apply for the study visa","Apply for the long-stay study visa for Malta.","Varies",null],["Travel and apply for the permit","Apply to Identità for your student residence permit.","After arrival",null]],
  "links":[["official","Identità — study permits for non-EU nationals","https://identita.gov.mt/expatriates-unit-main-page/noneu-nationals/non-employment-permits/study-research-trainees-volunteers-interns/","Official permit information"],["university","University of Malta — visa guidelines","https://www.um.edu.mt/international/students/visas/guidelines/","Step-by-step visa guidance"]]},

 {"code":"poland","name":"National visa (D) for studies","desc":"For full-time study at a Polish university. Kenyans apply in person at the Embassy of Poland in Nairobi after booking on e-konsulat.",
  "proc":"Book your appointment at least 2 months ahead","valid":"Up to 1 year, then a temporary residence permit","fee":"€135 at the Embassy in Nairobi (confirm before paying)","work":"Full-time university students can work without a separate permit",
  "reqs":[["academic","Certificate of admission from a Polish university"],["financial","Receipt for tuition (whole programme, or the first semester for programmes over 1 year)"],["financial","Proof of funds for living costs"],["health","Travel/health insurance"],["other","Appointment booked through e-konsulat"]],
  "steps":[["Get admitted","Apply to a Polish university and get your admission certificate.","4-12 weeks","Admission does not guarantee a visa."],["Pay tuition","Pay the fee and keep the receipt.","1 week",null],["Book on e-konsulat","Register for a visa appointment at the Embassy in Nairobi.","Book 2+ months ahead",null],["Attend the appointment","Submit your documents and pay the fee in person.","1 day",null],["After arrival","Apply for a temporary residence permit before the visa expires.","After arrival",null]],
  "links":[["official","Embassy of Poland in Nairobi — D-type national visa","https://www.gov.pl/web/kenya/d-type-national-visa","Official requirements for Kenyan applicants"],["official","e-konsulat — book a visa appointment","https://secure.e-konsulat.gov.pl","Official appointment system"]]},

 {"code":"turkey","name":"Student visa + residence permit (ikamet)","desc":"Kenyans apply for a student visa in person at the Turkish Embassy in Nairobi, then get a student residence permit through e-ikamet after arrival.",
  "proc":"Online application and appointment at the Embassy","valid":"Visa: 90 days; residence permit renewed yearly","fee":"Check with the Turkish Embassy in Nairobi","work":"Work needs a separate work permit",
  "reqs":[["academic","Acceptance letter from a Turkish university"],["health","Health insurance for the whole stay (the Embassy cannot waive this)"],["other","Valid passport and biometric photos"],["other","Student certificate from your university (for the residence permit)"]],
  "steps":[["Get admitted or win a scholarship","Apply to a Turkish university, or to Türkiye Scholarships (fully funded).","Varies","Türkiye Scholarships applications are free."],["Apply for the student visa","Book online and attend the Turkish Embassy in Nairobi.","2-4 weeks","Email the Embassy to confirm current requirements first."],["Travel","The student visa lets you stay 90 days.","—",null],["Apply on e-ikamet","Apply for your student residence permit online and attend the appointment.","After arrival",null]],
  "links":[["official","Turkish Embassy in Nairobi","https://nairobi-emb.mfa.gov.tr","Visa announcements for Kenya"],["official","e-ikamet — residence permit","https://e-ikamet.goc.gov.tr","Apply for your student residence permit"],["scholarship","Türkiye Scholarships","https://www.turkiyeburslari.gov.tr","Fully funded government scholarships"]]},

 {"code":"qatar","name":"Student residence permit (university-sponsored)","desc":"Your Qatari university sponsors your student visa and residence permit. You cannot apply on your own.",
  "proc":"Handled by your university","valid":"Renewed yearly while enrolled","fee":"Handled by your university","work":"Not allowed on a student permit",
  "reqs":[["academic","Admission to a university in Qatar (e.g. Qatar University)"],["financial","Tuition paid or a scholarship"],["health","Medical check and fingerprints after arrival"],["other","Valid passport"]],
  "steps":[["Get admitted","Apply to a university in Qatar.","Varies",null],["University applies for your visa","The university's international office applies for your student visa.","Varies",null],["Arrive and get your permit","Complete the medical check and fingerprints; the university issues your residence permit.","Within 1 month","You cannot leave Qatar until the permit is issued."]],
  "links":[["university","Qatar University — international students","https://www.qu.edu.qa/students/international-students","Admission and visa support"]]},

 {"code":"saudi","name":"Study visa (scholarship-based)","desc":"Saudi universities admit international students mainly on scholarships, through the Ministry of Education. IMPORTANT: Saudi visas have been suspended for travellers from Kenya since 30 Oct 2026 — do not pay anyone for a Saudi visa until this is lifted.",
  "proc":"Suspended for travellers from Kenya (since 30 Oct 2026)","valid":"Length of scholarship","fee":"Scholarship-based","work":"Not allowed",
  "reqs":[["academic","Scholarship and admission from a Saudi public university"],["other","Application through the Ministry of Education platform — never through an agent"],["other","Valid passport"]],
  "steps":[["Check the suspension","Saudi visas are suspended for travellers from Kenya since 30 Oct 2026.","—","Do not pay agents for Saudi student visas."],["Apply for a scholarship","Apply through the Ministry of Education when applications open.","Varies",null],["Visa after acceptance","Accepted students apply for the study visa through the official platform.","Varies",null]],
  "links":[["scholarship","Saudi Ministry of Education — university scholarships","https://moe.gov.sa/en/education/admission-and-registration/publicuniversitiesscholarships","Official scholarship information"]]},

 {"code":"bahrain","name":"Student residence permit (university-sponsored)","desc":"Your university in Bahrain sponsors your student residence permit. You cannot apply for a student visa yourself, and a visit visa cannot be converted.",
  "proc":"Can take 2 months or longer","valid":"1 year, renewable","fee":"Handled by your university","work":"Not allowed on a student permit",
  "reqs":[["academic","Admission to a licensed university in Bahrain"],["financial","Tuition paid or a scholarship"],["health","Health insurance for the whole stay"],["other","Apply from outside Bahrain"]],
  "steps":[["Get admitted","Apply to a university in Bahrain (e.g. University of Bahrain).","Varies",null],["University applies for you","The university sponsors and submits your residence permit application.","2+ months",null],["Travel","Enter Bahrain on the approved student permit.","—",null]],
  "links":[["university","University of Bahrain","https://www.uob.edu.bh","Admissions for international students"]]},

 {"code":"kuwait","name":"Student visa (institution-sponsored)","desc":"Your Kuwaiti university sponsors your student visa. Most international places outside the Gulf are at private universities; Kuwait University offers some scholarships.",
  "proc":"Handled by your university","valid":"1 year, renewable while enrolled","fee":"Handled by your university","work":"Not allowed",
  "reqs":[["academic","Acceptance letter from a Kuwaiti educational institution"],["other","Entry visa application form"],["other","Valid passport"]],
  "steps":[["Get admitted","Apply to a university in Kuwait.","Varies",null],["University applies for your visa","The university sponsors your student entry visa.","Varies",null],["Arrive and get residency","Complete residency steps after arrival.","Within 30 days",null]],
  "links":[["official","Kuwait Government — student visa","https://e.gov.kw/sites/kgoEnglish/Pages/Services/MOI/StudentEntryVisa.aspx","Official requirements"]]},

 {"code":"oman","name":"Student visa (sponsored by your institution)","desc":"The Royal Oman Police issues student visas to licensed institutions, which sponsor the student. Your university applies for you.",
  "proc":"Handled by your institution","valid":"1 year, renewable while enrolled","fee":"Paid through your institution","work":"Not allowed on a student visa",
  "reqs":[["academic","Enrolment letter from a licensed higher education institution in Oman"],["other","Recent passport photo"],["other","Valid passport"]],
  "steps":[["Get admitted","Apply to a licensed university or college in Oman.","Varies",null],["Institution applies","Your institution applies to the Royal Oman Police for your student visa.","Varies",null],["Travel and renew","Travel once approved; renew yearly while studying.","—",null]],
  "links":[["official","Study in Oman (Ministry of Higher Education)","https://studyinoman.moheri.gov.om/en-us/Why-Oman/Study-Visa","Official student visa guidance"]]}
]
$json$;
BEGIN
  FOR c IN SELECT * FROM jsonb_array_elements(data) LOOP
    IF EXISTS (SELECT 1 FROM student_visas WHERE country_code = c->>'code') THEN CONTINUE; END IF;
    INSERT INTO student_visas (country_code, visa_type, visa_name, description, processing_time, validity_period, application_fee, work_rights, is_active, "order")
    VALUES (c->>'code', 'Student', c->>'name', c->>'desc', c->>'proc', c->>'valid', c->>'fee', c->>'work', true, 1)
    RETURNING id INTO vid;
    FOR i IN 0 .. jsonb_array_length(c->'reqs') - 1 LOOP
      INSERT INTO visa_requirements (visa_id, category, requirement, is_required, "order")
      VALUES (vid, c->'reqs'->i->>0, c->'reqs'->i->>1, true, i + 1);
    END LOOP;
    FOR i IN 0 .. jsonb_array_length(c->'steps') - 1 LOOP
      INSERT INTO visa_steps (visa_id, step_number, title, description, estimated_time, tips)
      VALUES (vid, i + 1, c->'steps'->i->>0, c->'steps'->i->>1, c->'steps'->i->>2, c->'steps'->i->>3);
    END LOOP;
    FOR i IN 0 .. jsonb_array_length(c->'links') - 1 LOOP
      INSERT INTO visa_links (visa_id, country_code, link_type, name, url, description, "order")
      VALUES (vid, c->>'code', c->'links'->i->>0, c->'links'->i->>1, c->'links'->i->>2, c->'links'->i->>3, i + 1);
    END LOOP;
  END LOOP;
END $$;
