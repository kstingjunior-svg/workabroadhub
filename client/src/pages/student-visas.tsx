import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { usePageSeo } from "@/hooks/use-page-seo";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  GraduationCap,
  ArrowLeft,
  Clock,
  DollarSign,
  Calendar,
  Briefcase,
  FileText,
  CheckCircle2,
  ExternalLink,
  AlertTriangle,
  Globe,
  BookOpen,
  Building2,
  Heart,
  Landmark,
  Users,
  Plane,
  MapPin,
  Star,
  TrendingUp,
  Shield,
  ChevronRight,
  Sparkles,
  FileEdit,
  Send,
} from "lucide-react";
import { Link } from "wouter";
import type { StudentVisaWithDetails, VisaLink } from "@shared/schema";

const countryData = [
  { code: "usa", name: "USA", flagEmoji: "🇺🇸", color: "from-blue-600 to-red-600", accent: "bg-blue-500" },
  { code: "canada", name: "Canada", flagEmoji: "🇨🇦", color: "from-red-600 to-red-700", accent: "bg-red-500" },
  // 2026-07: Luxembourg added.
  { code: "luxembourg", name: "Luxembourg", flagEmoji: "🇱🇺", color: "from-sky-500 to-red-600", accent: "bg-sky-500" },
  { code: "uk", name: "UK", flagEmoji: "🇬🇧", color: "from-blue-700 to-red-700", accent: "bg-primary" },
  { code: "australia", name: "Australia", flagEmoji: "🇦🇺", color: "from-blue-600 to-yellow-500", accent: "bg-blue-500" },
  { code: "uae", name: "UAE", flagEmoji: "🇦🇪", color: "from-green-600 to-red-600", accent: "bg-green-500" },
  // "europe" holds the German student visa guide — labelled Germany so it isn't mistaken for all of Europe.
  { code: "europe", name: "Germany", flagEmoji: "🇩🇪", color: "from-neutral-800 to-red-600", accent: "bg-primary" },
  // 2026-12: the rest of the Job Destinations countries (data in student_visas, see scripts/seed-student-visas-2026-12.sql).
  { code: "ireland", name: "Ireland", flagEmoji: "🇮🇪", color: "from-green-600 to-orange-500", accent: "bg-green-500" },
  { code: "netherlands", name: "Netherlands", flagEmoji: "🇳🇱", color: "from-red-600 to-blue-700", accent: "bg-orange-500" },
  { code: "newzealand", name: "New Zealand", flagEmoji: "🇳🇿", color: "from-blue-800 to-red-600", accent: "bg-blue-500" },
  { code: "malta", name: "Malta", flagEmoji: "🇲🇹", color: "from-red-600 to-red-800", accent: "bg-red-500" },
  { code: "poland", name: "Poland", flagEmoji: "🇵🇱", color: "from-red-500 to-red-700", accent: "bg-red-500" },
  { code: "turkey", name: "Turkey", flagEmoji: "🇹🇷", color: "from-red-600 to-red-800", accent: "bg-red-500" },
  { code: "qatar", name: "Qatar", flagEmoji: "🇶🇦", color: "from-rose-800 to-rose-950", accent: "bg-rose-700" },
  { code: "saudi", name: "Saudi Arabia", flagEmoji: "🇸🇦", color: "from-green-700 to-green-900", accent: "bg-green-600" },
  { code: "bahrain", name: "Bahrain", flagEmoji: "🇧🇭", color: "from-red-600 to-red-800", accent: "bg-red-500" },
  { code: "kuwait", name: "Kuwait", flagEmoji: "🇰🇼", color: "from-green-600 to-red-600", accent: "bg-green-500" },
  { code: "oman", name: "Oman", flagEmoji: "🇴🇲", color: "from-red-600 to-green-600", accent: "bg-red-500" },
];

const categoryIcons: Record<string, typeof FileText> = {
  academic: BookOpen,
  financial: DollarSign,
  english: Globe,
  health: Heart,
  other: FileText,
};

const linkTypeIcons: Record<string, typeof ExternalLink> = {
  official: Landmark,
  university: Building2,
  scholarship: GraduationCap,
  embassy: Globe,
};

const countryHighlights: Record<string, { icon: typeof Star; title: string; value: string; link?: string }[]> = {
  usa: [
    { icon: Building2, title: "Top Universities", value: "4,000+", link: "https://www.topuniversities.com/university-rankings/world-university-rankings/2024?countries=us" },
    { icon: Users, title: "Int'l Students", value: "1M+", link: "https://opendoorsdata.org/data/international-students/all-places-of-origin/" },
    { icon: Briefcase, title: "OPT Duration", value: "12-36 months", link: "https://www.uscis.gov/working-in-the-united-states/students-and-exchange-visitors/optional-practical-training-opt-for-f-1-students" },
    { icon: TrendingUp, title: "Avg Starting Salary", value: "$60,000+", link: "https://www.bls.gov/oes/current/oes_nat.htm" },
  ],
  canada: [
    { icon: Building2, title: "DLIs", value: "1,500+", link: "https://www.canada.ca/en/immigration-refugees-citizenship/services/study-canada/study-permit/prepare/designated-learning-institutions-list.html" },
    { icon: Users, title: "Int'l Students", value: "800K+", link: "https://www.canada.ca/en/immigration-refugees-citizenship/corporate/reports-statistics/statistics-international-students.html" },
    { icon: Briefcase, title: "PGWP Duration", value: "Up to 3 years", link: "https://www.canada.ca/en/immigration-refugees-citizenship/services/study-canada/work/after-graduation.html" },
    { icon: MapPin, title: "PR Pathways", value: "Multiple", link: "https://www.canada.ca/en/immigration-refugees-citizenship/services/immigrate-canada/express-entry.html" },
  ],
  uk: [
    { icon: Building2, title: "Universities", value: "160+", link: "https://www.topuniversities.com/university-rankings/world-university-rankings/2024?countries=gb" },
    { icon: Clock, title: "Master's Duration", value: "1 year", link: "https://www.ukcisa.org.uk/Information--Advice/Studying--living-in-the-UK/Studying-in-the-UK" },
    { icon: Briefcase, title: "Graduate Route", value: "2-3 years", link: "https://www.gov.uk/graduate-visa" },
    { icon: Star, title: "World Rankings", value: "Top 100", link: "https://www.timeshighereducation.com/world-university-rankings/2024/world-ranking" },
  ],
  australia: [
    { icon: Building2, title: "Universities", value: "43", link: "https://www.topuniversities.com/university-rankings/world-university-rankings/2024?countries=au" },
    { icon: Users, title: "Int'l Students", value: "700K+", link: "https://www.education.gov.au/international-education-data-and-research/international-student-monthly-summary-and-data-tables" },
    { icon: Briefcase, title: "Post-Study Work", value: "2-4 years", link: "https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/temporary-graduate-485" },
    { icon: DollarSign, title: "Min Wage", value: "$23+/hr", link: "https://www.fairwork.gov.au/pay-and-wages/minimum-wages" },
  ],
  uae: [
    { icon: Building2, title: "Universities", value: "70+", link: "https://www.topuniversities.com/university-rankings/world-university-rankings/2024?countries=ae" },
    { icon: Globe, title: "Tax-Free Income", value: "0%", link: "https://u.ae/en/information-and-services/finance-and-investment/taxation" },
    { icon: MapPin, title: "Strategic Location", value: "Global Hub", link: "https://www.mohesr.gov.ae/en/higher-education-in-uae" },
    { icon: Star, title: "Growing Education", value: "Hub", link: "https://u.ae/en/information-and-services/education/higher-education" },
  ],
  europe: [
    { icon: DollarSign, title: "Blocked Account", value: "€11,904/year", link: "https://www.auswaertiges-amt.de/en/sperrkonto/388600" },
    { icon: DollarSign, title: "Tuition (Public)", value: "Free-Low", link: "https://www.study.eu/article/free-education-in-europe-a-reality" },
    { icon: Globe, title: "Schengen Access", value: "29 Countries", link: "https://home-affairs.ec.europa.eu/policies/schengen-borders-and-visa/schengen-area_en" },
    { icon: Briefcase, title: "Job Seeker Visa", value: "Available", link: "https://www.make-it-in-germany.com/en/visa-residence/types/job-search" },
  ],
  // 2026-07: Luxembourg (Tony's request).
  luxembourg: [
    { icon: Building2, title: "Universities",         value: "1 public + Sacred Heart", link: "https://wwwen.uni.lu/" },
    { icon: DollarSign, title: "Tuition (Uni Lux)",   value: "€400/semester",           link: "https://wwwen.uni.lu/students/registration_and_admission/fees_and_scholarships" },
    { icon: Users,      title: "Int'l Students",      value: "~57%",                    link: "https://wwwen.uni.lu/university/about/facts_and_figures" },
    { icon: Briefcase,  title: "Post-Study Work",     value: "9-month search visa",     link: "https://guichet.public.lu/en/citoyens/immigration/etudiant.html" },
  ],
  // 2026-12: facts checked 17 Dec 2026; each tile links to its source.
  ireland: [
    { icon: DollarSign, title: "Visa Fee", value: "€60 single entry", link: "https://www.ireland.ie/en/kenya/nairobi/services/visas/visas-for-ireland/" },
    { icon: DollarSign, title: "Funds Needed", value: "€10,000/year", link: "https://www.irishimmigration.ie/coming-to-study-in-ireland/what-are-my-study-visa-options/how-to-apply-for-long-term-study-visa/" },
    { icon: Building2, title: "Find a College", value: "Education in Ireland", link: "https://www.educationinireland.com/en/" },
  ],
  netherlands: [
    { icon: DollarSign, title: "Permit Fee (2026)", value: "€254", link: "https://ind.nl/en" },
    { icon: Globe, title: "Apply For Courses", value: "Studielink", link: "https://www.studielink.nl" },
    { icon: Building2, title: "Find a Programme", value: "Study in NL", link: "https://www.studyinnl.org" },
  ],
  newzealand: [
    { icon: DollarSign, title: "Visa Fee", value: "From NZD 750", link: "https://www.immigration.govt.nz/visas/fee-paying-student-visa/" },
    { icon: Clock, title: "Visa Length", value: "Up to 4 years", link: "https://www.immigration.govt.nz/visas/fee-paying-student-visa/" },
    { icon: Building2, title: "Find a Course", value: "Study with NZ", link: "https://www.studywithnewzealand.govt.nz/en" },
  ],
  malta: [
    { icon: Landmark, title: "Permits", value: "Identità", link: "https://identita.gov.mt/expatriates-unit-main-page/noneu-nationals/non-employment-permits/study-research-trainees-volunteers-interns/" },
    { icon: Building2, title: "University of Malta", value: "Visa guide", link: "https://www.um.edu.mt/international/students/visas/guidelines/" },
  ],
  poland: [
    { icon: DollarSign, title: "Visa Fee (Nairobi)", value: "€135", link: "https://www.gov.pl/web/kenya/d-type-national-visa" },
    { icon: Clock, title: "Book Appointment", value: "2+ months ahead", link: "https://secure.e-konsulat.gov.pl" },
    { icon: Briefcase, title: "Student Work", value: "No permit needed", link: "https://www.gov.pl/web/kenya/d-type-national-visa" },
  ],
  turkey: [
    { icon: Star, title: "Türkiye Scholarships", value: "Fully funded", link: "https://www.turkiyeburslari.gov.tr" },
    { icon: Landmark, title: "Residence Permit", value: "e-ikamet", link: "https://e-ikamet.goc.gov.tr" },
    { icon: MapPin, title: "Apply In Nairobi", value: "Turkish Embassy", link: "https://nairobi-emb.mfa.gov.tr" },
  ],
  qatar: [
    { icon: Building2, title: "Sponsor", value: "Your university", link: "https://www.qu.edu.qa/students/international-students" },
  ],
  saudi: [
    { icon: AlertTriangle, title: "Visas for Kenyans", value: "Suspended since 30 Oct 2026" },
    { icon: Star, title: "Route", value: "Scholarships only", link: "https://moe.gov.sa/en/education/admission-and-registration/publicuniversitiesscholarships" },
  ],
  bahrain: [
    { icon: Building2, title: "Sponsor", value: "Your university", link: "https://www.uob.edu.bh" },
  ],
  kuwait: [
    { icon: Landmark, title: "Student Visa", value: "Official requirements", link: "https://e.gov.kw/sites/kgoEnglish/Pages/Services/MOI/StudentEntryVisa.aspx" },
  ],
  oman: [
    { icon: Landmark, title: "Student Visa", value: "Study in Oman", link: "https://studyinoman.moheri.gov.om/en-us/Why-Oman/Study-Visa" },
  ],
};

function HeroSection({ country }: { country: typeof countryData[0] }) {
  const highlights = countryHighlights[country.code] || [];
  
  return (
    <div className={`relative overflow-hidden rounded-xl bg-gradient-to-r ${country.color} p-6 md:p-8 text-white mb-8`} data-testid={`hero-section-${country.code}`}>
<div className="absolute inset-0 bg-black/20" />
      <div className="absolute top-0 right-0 opacity-10 text-[200px] leading-none -mr-10 -mt-10">
        {country.flagEmoji}
      </div>
      <div className="relative z-10">
        <div className="flex items-center gap-3 mb-4">
          <span className="text-5xl">{country.flagEmoji}</span>
          <div>
            <h2 className="text-3xl md:text-4xl font-bold" data-testid={`text-country-title-${country.code}`}>Study in {country.name}</h2>
            <p className="text-white/80 mt-1">Complete guide to student visas and opportunities</p>
          </div>
        </div>
        
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-6">
          {highlights.map((item, i) => {
            const Icon = item.icon;
            const content = (
              <>
                <div className="flex items-center gap-2 mb-1">
                  <Icon className="h-4 w-4" />
                  <span className="text-sm text-white/80">{item.title}</span>
                  {item.link && <ExternalLink className="h-3 w-3 opacity-60" />}
                </div>
                <p className="text-xl font-bold" data-testid={`stat-value-${country.code}-${i}`}>{item.value}</p>
              </>
            );
            
            if (item.link) {
              return (
                <a 
                  key={i} 
                  href={item.link} 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="bg-white/10 backdrop-blur-sm rounded-lg p-3 hover:bg-white/20 transition-colors cursor-pointer block" 
                  data-testid={`stat-${country.code}-${i}`}
                >
                  {content}
                </a>
              );
            }
            
            return (
              <div key={i} className="bg-white/10 backdrop-blur-sm rounded-lg p-3" data-testid={`stat-${country.code}-${i}`}>
                {content}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function QuickNavigation({ visa }: { visa: StudentVisaWithDetails }) {
  return (
    <div className="flex flex-wrap gap-2 mb-6">
      <Badge variant="outline" className="flex items-center gap-1 py-1.5 px-3">
        <FileText className="h-3 w-3" />
        {visa.requirements.length} Requirements
      </Badge>
      <Badge variant="outline" className="flex items-center gap-1 py-1.5 px-3">
        <Users className="h-3 w-3" />
        {visa.steps.length} Steps
      </Badge>
      {visa.processingTime && (
        <Badge variant="outline" className="flex items-center gap-1 py-1.5 px-3">
          <Clock className="h-3 w-3" />
          {visa.processingTime}
        </Badge>
      )}
      {visa.applicationFee && (
        <Badge variant="outline" className="flex items-center gap-1 py-1.5 px-3">
          <DollarSign className="h-3 w-3" />
          {visa.applicationFee}
        </Badge>
      )}
    </div>
  );
}

function VisaOverviewCard({ visa }: { visa: StudentVisaWithDetails }) {
  return (
    <Card className="mb-6 overflow-hidden">
      <div className="bg-primary/5 border-b p-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2 bg-primary/10 rounded-lg">
              <GraduationCap className="h-6 w-6 text-primary" />
            </div>
            <div>
              <CardTitle className="text-xl">{visa.visaName}</CardTitle>
              <CardDescription className="mt-1">{visa.description}</CardDescription>
            </div>
          </div>
          <Badge className="text-sm">{visa.visaType}</Badge>
        </div>
      </div>
      
      <CardContent className="p-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {visa.processingTime && (
            <div className="p-3 bg-muted/50 rounded-lg">
              <div className="flex items-center gap-2 text-muted-foreground mb-1">
                <Clock className="h-4 w-4" />
                <span className="text-xs font-medium">Processing Time</span>
              </div>
              <p className="font-semibold">{visa.processingTime}</p>
            </div>
          )}
          {visa.applicationFee && (
            <div className="p-3 bg-muted/50 rounded-lg">
              <div className="flex items-center gap-2 text-muted-foreground mb-1">
                <DollarSign className="h-4 w-4" />
                <span className="text-xs font-medium">Application Fee</span>
              </div>
              <p className="font-semibold">{visa.applicationFee}</p>
            </div>
          )}
          {visa.validityPeriod && (
            <div className="p-3 bg-muted/50 rounded-lg">
              <div className="flex items-center gap-2 text-muted-foreground mb-1">
                <Calendar className="h-4 w-4" />
                <span className="text-xs font-medium">Validity Period</span>
              </div>
              <p className="font-semibold">{visa.validityPeriod}</p>
            </div>
          )}
          {visa.workRights && (
            <div className="p-3 bg-muted/50 rounded-lg">
              <div className="flex items-center gap-2 text-muted-foreground mb-1">
                <Briefcase className="h-4 w-4" />
                <span className="text-xs font-medium">Work Rights</span>
              </div>
              <p className="font-semibold">{visa.workRights}</p>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function RequirementsSection({ visa }: { visa: StudentVisaWithDetails }) {
  const groupedRequirements = visa.requirements.reduce((acc, req) => {
    const cat = req.category || "other";
    if (!acc[cat]) acc[cat] = [];
    acc[cat].push(req);
    return acc;
  }, {} as Record<string, typeof visa.requirements>);

  const categoryLabels: Record<string, string> = {
    academic: "Academic Requirements",
    financial: "Financial Requirements", 
    english: "English Language",
    health: "Health & Insurance",
    other: "Other Documents",
  };

  const categoryColors: Record<string, string> = {
    academic: "bg-blue-500",
    financial: "bg-green-500",
    english: "bg-purple-500",
    health: "bg-red-500",
    other: "bg-gray-500",
  };

  const requiredCount = visa.requirements.filter(r => r.isRequired).length;
  const completionPercent = 0;

  return (
    <Card className="mb-6">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-orange-500/10 rounded-lg">
              <FileText className="h-5 w-5 text-orange-500" />
            </div>
            <div>
              <CardTitle className="text-lg">Requirements & Documents</CardTitle>
              <CardDescription>{requiredCount} required documents</CardDescription>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">Preparation Progress</span>
            <Progress value={completionPercent} className="w-24 h-2" />
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <Accordion type="multiple" className="w-full space-y-2">
          {Object.entries(groupedRequirements).map(([category, reqs]) => {
            const Icon = categoryIcons[category] || FileText;
            const color = categoryColors[category] || "bg-gray-500";
            const requiredInCategory = reqs.filter(r => r.isRequired).length;
            
            return (
              <AccordionItem key={category} value={category} className="border rounded-lg px-4">
                <AccordionTrigger className="hover:no-underline py-3">
                  <div className="flex items-center gap-3">
                    <div className={`p-1.5 ${color} rounded text-white`}>
                      <Icon className="h-4 w-4" />
                    </div>
                    <span className="font-medium">{categoryLabels[category] || category}</span>
                    <Badge variant="secondary" className="ml-2">
                      {requiredInCategory}/{reqs.length}
                    </Badge>
                  </div>
                </AccordionTrigger>
                <AccordionContent>
                  <ul className="space-y-3 py-2">
                    {reqs.map((req) => (
                      <li key={req.id} className="flex items-start gap-3 p-2 rounded-lg hover:bg-muted/50 transition-colors">
                        <div className={`mt-0.5 p-1 rounded-full ${req.isRequired ? "bg-green-100 text-green-600" : "bg-muted text-muted-foreground"}`}>
                          <CheckCircle2 className="h-4 w-4" />
                        </div>
                        <div className="flex-1">
                          <p className="font-medium text-sm">{req.requirement}</p>
                          {!req.isRequired && (
                            <Badge variant="outline" className="mt-1 text-xs">
                              Optional
                            </Badge>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </AccordionContent>
              </AccordionItem>
            );
          })}
        </Accordion>
      </CardContent>
    </Card>
  );
}

function ApplicationStepsSection({ visa }: { visa: StudentVisaWithDetails }) {
  if (visa.steps.length === 0) return null;

  return (
    <Card className="mb-6">
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="p-2 bg-blue-500/10 rounded-lg">
            <Users className="h-5 w-5 text-primary" />
          </div>
          <div>
            <CardTitle className="text-lg">Application Process</CardTitle>
            <CardDescription>Follow these {visa.steps.length} steps to apply</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="relative">
          <div className="absolute left-[19px] top-0 bottom-0 w-0.5 bg-gradient-to-b from-primary via-primary/50 to-muted" />
          
          <div className="space-y-6">
            {visa.steps.map((step, index) => (
              <div key={step.id} className="relative flex gap-4">
                <div className={`relative z-10 flex-shrink-0 w-10 h-10 rounded-full flex items-center justify-center text-white font-bold text-sm ${
                  index === 0 ? "bg-primary" : "bg-primary/70"
                }`}>
                  {step.stepNumber}
                </div>
                
                <Card className="flex-1 hover-elevate">
                  <CardContent className="p-4">
                    <h4 className="font-semibold mb-2">{step.title}</h4>
                    <p className="text-sm text-muted-foreground mb-3">{step.description}</p>
                    
                    <div className="flex flex-wrap gap-3">
                      {step.estimatedTime && (
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground bg-muted/50 rounded-full px-2.5 py-1">
                          <Clock className="h-3 w-3" />
                          {step.estimatedTime}
                        </div>
                      )}
                      {step.tips && (
                        <div className="flex items-center gap-1.5 text-xs text-primary bg-primary/10 rounded-full px-2.5 py-1">
                          <Sparkles className="h-3 w-3" />
                          Pro Tip Available
                        </div>
                      )}
                    </div>
                    
                    {step.tips && (
                      <div className="mt-3 p-3 bg-primary/5 border border-primary/20 rounded-lg">
                        <p className="text-sm text-primary flex items-start gap-2">
                          <AlertTriangle className="h-4 w-4 mt-0.5 flex-shrink-0" />
                          <span>{step.tips}</span>
                        </p>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function UsefulLinks({ links }: { links: VisaLink[] }) {
  const groupedLinks = links.reduce((acc, link) => {
    const type = link.linkType || "official";
    if (!acc[type]) acc[type] = [];
    acc[type].push(link);
    return acc;
  }, {} as Record<string, VisaLink[]>);

  const linkTypeLabels: Record<string, string> = {
    official: "Government Portal Links",
    university: "University Portals",
    scholarship: "Scholarships & Funding",
    embassy: "Embassies & Consulates",
  };

  const linkTypeColors: Record<string, string> = {
    official: "bg-blue-500",
    university: "bg-purple-500",
    scholarship: "bg-green-500",
    embassy: "bg-orange-500",
  };

  return (
    <Card className="mb-6">
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="p-2 bg-green-500/10 rounded-lg">
            <ExternalLink className="h-5 w-5 text-green-500" />
          </div>
          <div>
            <CardTitle className="text-lg">Useful Resources</CardTitle>
            <CardDescription>Official links and helpful portals</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="space-y-6">
          {Object.entries(groupedLinks).map(([type, typeLinks]) => {
            const Icon = linkTypeIcons[type] || ExternalLink;
            const color = linkTypeColors[type] || "bg-gray-500";
            
            return (
              <div key={type}>
                <div className="flex items-center gap-2 mb-3">
                  <div className={`p-1 ${color} rounded text-white`}>
                    <Icon className="h-3.5 w-3.5" />
                  </div>
                  <h3 className="font-semibold">{linkTypeLabels[type] || type}</h3>
                </div>
                
                <div className="grid sm:grid-cols-2 gap-3">
                  {typeLinks.map((link) => (
                    <a
                      key={link.id}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group block"
                      data-testid={`link-visa-${link.id}`}
                    >
                      <div className="flex items-center justify-between p-3 border rounded-lg hover-elevate transition-all group-hover:border-primary/50">
                        <div className="flex-1 min-w-0">
                          <h4 className="font-medium text-sm truncate group-hover:text-primary transition-colors">
                            {link.name}
                          </h4>
                          {link.description && (
                            <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">
                              {link.description}
                            </p>
                          )}
                        </div>
                        <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-primary transition-colors ml-2" />
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

function NeedHelpSection() {
  return (
    <Card className="bg-gradient-to-br from-primary/5 to-primary/10 border-primary/20" data-testid="section-need-help">
      <CardContent className="p-6">
        <div className="flex flex-col md:flex-row items-start md:items-center gap-6">
          <div className="flex-1">
            <div className="flex items-center gap-2 mb-2">
              <Shield className="h-5 w-5 text-primary" />
              <h3 className="font-bold text-lg" data-testid="text-need-help-title">Need Help With Your Application?</h3>
            </div>
            <p className="text-muted-foreground text-sm mb-4">
              Our professional writers can help you craft compelling application documents that stand out.
            </p>
            <div className="flex flex-wrap gap-4">
              <Link href="/services">
                <Button className="gap-2" data-testid="button-sop-service">
                  <FileEdit className="h-4 w-4" />
                  SOP Writing - KES 4,000
                </Button>
              </Link>
              <Link href="/services">
                <Button variant="outline" className="gap-2" data-testid="button-motivation-letter-service">
                  <Send className="h-4 w-4" />
                  Motivation Letter - KES 3,000
                </Button>
              </Link>
            </div>
          </div>
          <div className="hidden md:block">
            <div className="relative">
              <div className="absolute inset-0 bg-primary/20 rounded-full blur-2xl" />
              <div className="relative p-4 bg-background rounded-xl border">
                <Plane className="h-12 w-12 text-primary" />
              </div>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function CountryVisaContent({ countryCode, country }: { countryCode: string; country: typeof countryData[0] }) {
  const { data: visas, isLoading } = useQuery<StudentVisaWithDetails[]>({
    queryKey: ["/api/student-visas", countryCode],
  });

  const { data: links } = useQuery<VisaLink[]>({
    queryKey: ["/api/visa-links", countryCode],
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-48 w-full rounded-xl" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!visas || visas.length === 0) {
    return (
      <>
        <HeroSection country={country} />
        <Card>
          <CardContent className="p-8 text-center">
            <GraduationCap className="h-16 w-16 text-muted-foreground mx-auto mb-4 opacity-50" />
            <h3 className="font-bold text-xl mb-2">Coming Soon</h3>
            <p className="text-muted-foreground max-w-md mx-auto">
              Detailed student visa information for {country.name} is being prepared. Check back soon for comprehensive guidance!
            </p>
          </CardContent>
        </Card>
      </>
    );
  }

  return (
    <div className="space-y-6">
      <HeroSection country={country} />
      
      <Card className="bg-amber-50 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800">
        <CardContent className="p-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-600 mt-0.5 flex-shrink-0" />
            <div className="text-sm">
              <p className="font-semibold text-amber-800 dark:text-amber-200">Important Disclaimer</p>
              <p className="text-amber-700 dark:text-amber-300 mt-1">
                This information is for guidance only. Always verify requirements with official embassy or immigration websites. 
                Requirements may change without notice. WorkAbroad Hub is NOT an immigration consultancy.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {visas.map((visa) => (
        <div key={visa.id}>
          <VisaOverviewCard visa={visa} />
          <QuickNavigation visa={visa} />
          <RequirementsSection visa={visa} />
          <ApplicationStepsSection visa={visa} />
        </div>
      ))}

      {links && links.length > 0 && <UsefulLinks links={links} />}
      
      <NeedHelpSection />
    </div>
  );
}

// ── Paywall component shown to non-Pro users ──────────────────────────────
// Founder decision: Student Visa application content is Pro-only (KES 4,500/yr
// or KES 1,000/mo). Free users see the country list + first overview but the
// detailed step-by-step is gated. Aligned with the homepage widget framing.
function StudentVisaPaywall() {
  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-50 bg-background/95 backdrop-blur-md border-b">
        <div className="container max-w-3xl mx-auto px-4 py-3">
          <Link href="/">
            <Button variant="ghost" size="sm" data-testid="button-back">
              <ArrowLeft className="h-4 w-4 mr-2" /> Home
            </Button>
          </Link>
        </div>
      </header>
      <main className="container max-w-2xl mx-auto px-4 py-8 sm:py-12 space-y-6">
        <div className="text-center space-y-3">
          <div className="inline-flex h-16 w-16 rounded-full bg-gradient-to-br from-violet-500 to-purple-600 items-center justify-center mb-1">
            <GraduationCap className="h-8 w-8 text-white" />
          </div>
          <h1 className="text-3xl font-bold tracking-tight">Student Visa Application</h1>
          <p className="text-base text-muted-foreground leading-relaxed">
            Step-by-step guidance to apply for a student visa to study in USA,
            Canada, UK, Australia, UAE, or Germany — by yourself, no agent.
          </p>
        </div>

        <Card className="border-violet-200 dark:border-violet-900/60 bg-gradient-to-b from-violet-50/60 to-white dark:from-violet-950/30 dark:to-slate-950">
          <CardContent className="p-5 sm:p-6 space-y-4">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-violet-700 dark:text-violet-300">
                What's inside
              </p>
              <ul className="space-y-1.5 text-sm">
                <li className="flex items-start gap-2"><CheckCircle2 className="h-4 w-4 text-violet-600 dark:text-violet-400 mt-0.5 shrink-0" /> Country-by-country visa requirements (USA, Canada, UK, Australia, UAE, Germany)</li>
                <li className="flex items-start gap-2"><CheckCircle2 className="h-4 w-4 text-violet-600 dark:text-violet-400 mt-0.5 shrink-0" /> Document checklist per country with KES costs</li>
                <li className="flex items-start gap-2"><CheckCircle2 className="h-4 w-4 text-violet-600 dark:text-violet-400 mt-0.5 shrink-0" /> Step-by-step application instructions you can follow yourself</li>
                <li className="flex items-start gap-2"><CheckCircle2 className="h-4 w-4 text-violet-600 dark:text-violet-400 mt-0.5 shrink-0" /> Direct apply links to official government portals</li>
                <li className="flex items-start gap-2"><CheckCircle2 className="h-4 w-4 text-violet-600 dark:text-violet-400 mt-0.5 shrink-0" /> University & college shortlists per country</li>
                <li className="flex items-start gap-2"><CheckCircle2 className="h-4 w-4 text-violet-600 dark:text-violet-400 mt-0.5 shrink-0" /> Minimum-wage + part-time work rules so you can plan finances</li>
              </ul>
            </div>

            <div className="rounded-xl bg-card dark:bg-slate-900 border border-violet-200 dark:border-violet-900 p-4 space-y-3">
              <div className="flex items-baseline justify-between gap-3 flex-wrap">
                <div>
                  <div className="text-3xl font-bold">KES 4,500<span className="text-base font-normal text-muted-foreground"> / year</span></div>
                  <p className="text-xs text-muted-foreground">or KES 1,000/month — same access</p>
                </div>
                <Badge className="bg-violet-600 text-white border-0">Pro plan</Badge>
              </div>
              <Link href="/pricing">
                <Button className="w-full bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-700 hover:to-purple-700 text-white font-bold" size="lg" data-testid="button-upgrade-pro">
                  Get advisor guidance → see plans
                </Button>
              </Link>
              <p className="text-[11px] text-muted-foreground text-center">
                Pro also includes job alerts, CV tools, recruitment agency verification, and WhatsApp support.
              </p>
            </div>
          </CardContent>
        </Card>

        <p className="text-xs text-muted-foreground text-center">
          Already have Pro? Sign in to unlock the full student-visa guide.
        </p>
      </main>
    </div>
  );
}

export default function StudentVisas() {
  usePageSeo({
    title:       "Student Visas for Kenyans (2026) — Study Abroad in 18 Countries: Canada, UK, USA, Australia, Germany, Ireland, Turkey & More",
    description: "Student-visa guide for Kenyans for 18 countries: requirements, fees, steps and official links to apply — Canada, UK, USA, Australia, Germany, Ireland, Netherlands, New Zealand, Poland, Malta, Turkey, the Gulf and more.",
    path:        "/student-visas",
    keywords:    ["student visa kenya", "study abroad kenya", "canada student visa kenya", "uk student visa kenya", "kenya scholarships abroad"],
  });

  const { user } = useAuth();
  const { data: userPlan } = useQuery<{ planId: string } | null>({
    queryKey: ["/api/user/plan"],
    enabled: !!user,
  });
  // Pro access: yearly (planId="pro"), monthly (planId="monthly"), or one-day trial.
  const isPaidTier = !!userPlan && ["pro", "monthly", "trial"].includes(userPlan.planId);

  const [selectedCountry, setSelectedCountry] = useState("usa");
  const currentCountry = countryData.find(c => c.code === selectedCountry) || countryData[0];

  // Block access for everyone who's NOT signed-in or who's on a free plan.
  if (!user || !isPaidTier) {
    return <StudentVisaPaywall />;
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-50 bg-background/95 backdrop-blur-md border-b">
        <div className="container max-w-6xl mx-auto px-4 py-3">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Link href="/">
                <Button variant="ghost" size="icon" data-testid="button-back">
                  <ArrowLeft className="h-5 w-5" />
                </Button>
              </Link>
              <div className="flex items-center gap-2">
                <div className="p-1.5 bg-primary/10 rounded-lg">
                  <GraduationCap className="h-5 w-5 text-primary" />
                </div>
                <div>
                  <div className="mb-4 rounded-xl border border-primary/20 dark:border-blue-800 bg-primary/5 dark:bg-blue-950/30 px-4 py-3 text-sm text-primary dark:text-slate-200">
                    <strong>Educational Guide:</strong> This guide is for educational purposes only. Visa requirements may change. Always confirm the latest requirements with the relevant embassy or immigration authority.
                  </div>
                                    <h1 className="text-lg font-bold">Student Visa — Educational Guide</h1>
                  <p className="text-xs text-muted-foreground hidden sm:block">Complete study abroad information</p>
                </div>
              </div>
            </div>
            <Badge variant="outline" className="hidden sm:flex items-center gap-1">
              <Globe className="h-3 w-3" />
              {countryData.length} Countries
            </Badge>
          </div>
        </div>
      </header>

      <main className="container max-w-6xl mx-auto px-4 py-6 pb-20">
        <Tabs value={selectedCountry} onValueChange={setSelectedCountry}>
          <div className="sticky top-[57px] z-40 bg-background/95 backdrop-blur-md py-3 -mx-4 px-4 mb-6 border-b">
            <TabsList className="flex flex-nowrap md:flex-wrap justify-start w-full h-auto gap-1 p-1 bg-muted/50 overflow-x-auto">
              {countryData.map((country) => (
                <TabsTrigger
                  key={country.code}
                  value={country.code}
                  className="shrink-0 flex items-center justify-center gap-1.5 px-3 py-2 data-[state=active]:bg-background data-[state=active]:shadow-sm"
                  data-testid={`tab-${country.code}`}
                >
                  <span className="text-lg">{country.flagEmoji}</span>
                  <span className="text-sm">{country.name}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </div>

          {countryData.map((country) => (
            <TabsContent key={country.code} value={country.code} className="mt-0">
              <CountryVisaContent countryCode={country.code} country={country} />
            </TabsContent>
          ))}
        </Tabs>
      </main>
    </div>
  );
}
