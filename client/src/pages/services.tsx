import { useQuery } from "@tanstack/react-query";
import { fetchCsrfToken, clearCsrfToken } from "@/lib/queryClient";
import { usePageSeo } from "@/hooks/use-page-seo";
import { useAuth } from "@/hooks/use-auth";
import { trackServerEvent } from "@/lib/analytics";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import ConsultationBookingModal from "@/components/consultation-booking-modal";
import { useToast } from "@/hooks/use-toast";
import {
  Globe,
  ArrowLeft,
  FileEdit,
  MessageSquare,
  Compass,
  Linkedin,
  Headphones,
  FileCheck,
  ShieldCheck,
  BellRing,
  Briefcase,
  MapPin,
  Check,
  Star,
  Flame,
  Sparkles,
  RefreshCw,
  Search,
  PhoneCall,
  AlertCircle,
  RotateCcw,
} from "lucide-react";
import { Link } from "wouter";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import type { Service } from "@shared/schema";
import { getServiceSLA } from "@shared/sla-config";
import { loadServices, getCachedServices, clearServicesCache } from "@/lib/services";

// 2026-11-29: the two Write-from-Scratch products advertised on the dashboard
// (KES 300 each, price enforced server-side in server/routes/write-from-scratch.ts).
// They aren't rows in the services table, so they're added here and routed
// through FREE_TOOL_ROUTES below (navigate, no /api/pay).
const WRITE_FROM_SCRATCH_CARDS: Service[] = [
  {
    id: "write_cv", slug: "write_cv", code: "write_cv", name: "Write My CV",
    description: "No CV yet? Answer a few questions and get a complete, professional CV written from scratch.",
    price: 300, currency: "KES", isActive: true, order: 2, category: "CV & Documents", badge: null,
    features: ["Written from your answers — no CV needed", "Professional, recruiter-friendly layout", "Word + PDF download", "Ready in minutes"],
    isSubscription: false, subscriptionPeriod: null, flashSale: false, discountPercent: 0, saleStart: null, saleEnd: null,
  } as unknown as Service,
  {
    id: "write_cover_letter", slug: "write_cover_letter", code: "write_cover_letter", name: "Cover Letter",
    description: "A tailored cover letter for the job you're applying to, written from scratch.",
    price: 300, currency: "KES", isActive: true, order: 3, category: "CV & Documents", badge: null,
    features: ["Tailored to the role and country", "Sounds like you, not a template", "Word + PDF download", "Ready in minutes"],
    isSubscription: false, subscriptionPeriod: null, flashSale: false, discountPercent: 0, saleStart: null, saleEnd: null,
  } as unknown as Service,
];

const CATEGORIES = [
  { key: "All", label: "All Services" },
  { key: "CV & Documents", label: "CV & Docs" },
  { key: "Interview & Profile", label: "Interview" },
  { key: "Legal & Verification", label: "Legal" },
  { key: "Job Search Tools", label: "Job Tools" },
  { key: "Support Plans", label: "Support" },
];

const SERVICE_ICONS: Record<string, any> = {
  "CV Health Check": Search,
  "CV Revamp": FileEdit,
  "ATS CV Optimization": FileEdit,
  "Country-Specific CV Rewrite": FileCheck,
  "Cover Letter Writing": FileEdit,
  "ATS + Cover Letter Bundle": FileCheck,
  "SOP / Statement of Purpose": FileEdit,
  "Motivation Letter Writing": FileEdit,
  "Interview Coaching": MessageSquare,
  "Interview Preparation Pack": MessageSquare,
  "Visa Guidance Session": Compass,
  "LinkedIn Profile Optimization": Linkedin,
  "Employment Contract Review": ShieldCheck,
  "Employer Verification Report": Search,
  "Premium WhatsApp Support": Headphones,
  "Premium Job Alerts": BellRing,
  "Abroad Worker Emergency Support": PhoneCall,
  "Pre-Departure Orientation Pack": MapPin,
  "Guided Apply Mode": Briefcase,
  "Job Pack — 5 Applications": Briefcase,
  "Assisted Apply Lite": Briefcase,
  "Application Tracking Pro": RefreshCw,
  "Reminder & Deadline Alerts": BellRing,
};

const BADGE_CONFIG: Record<string, { label: string; className: string; icon: any }> = {
  Popular: {
    label: "Popular",
    className: "bg-orange-100 text-orange-700 border-orange-200 dark:bg-orange-950 dark:text-orange-300",
    icon: Flame,
  },
  "Most Popular": {
    label: "🔥 Most Popular",
    className: "bg-red-100 text-red-700 border-red-200 dark:bg-red-950 dark:text-red-300",
    icon: Flame,
  },
  "Best Value": {
    label: "Best Value",
    className: "bg-green-100 text-green-700 border-green-200 dark:bg-green-950 dark:text-green-300",
    icon: Star,
  },
  New: {
    label: "New",
    className: "bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-950 dark:text-blue-300",
    icon: Sparkles,
  },
  Premium: {
    label: "Premium",
    className: "bg-purple-100 text-purple-700 border-purple-200 dark:bg-purple-950 dark:text-purple-300",
    icon: Star,
  },
};

function formatPrice(price: number, isSubscription?: boolean, period?: string | null) {
  if (price === 0) return "FREE";
  const formatted = new Intl.NumberFormat("en-KE", {
    style: "currency",
    currency: "KES",
    minimumFractionDigits: 0,
  }).format(price);
  if (isSubscription && period) return `${formatted}/${period === "monthly" ? "mo" : "yr"}`;
  return formatted;
}

function ServiceCardSkeleton() {
  return (
    <Card>
      <CardContent className="p-5">
        <Skeleton className="h-10 w-10 rounded-xl mb-3" />
        <Skeleton className="h-5 w-3/4 mb-1" />
        <Skeleton className="h-4 w-full mb-1" />
        <Skeleton className="h-4 w-5/6 mb-4" />
        <div className="space-y-1 mb-4">
          {[1, 2, 3].map((i) => <Skeleton key={i} className="h-3 w-full" />)}
        </div>
        <Skeleton className="h-9 w-full" />
      </CardContent>
    </Card>
  );
}

export default function Services() {
  // 2026-08 SEO: /services was showing the homepage title, was penalised
  // by Google (98% traffic drop) as a duplicate. Unique title targets
  // the "professional CV writing kenya" long-tail queries.
  usePageSeo({
    title:       "Professional CV, Cover Letter & Career Services for Kenyans — Pay by M-Pesa | WorkAbroad Hub",
    description: "ATS-optimised CV rewrite, cover letters, SoP, LinkedIn optimisation, and interview coaching for Kenyans seeking overseas jobs. Delivered in minutes. CV Revamp from KES 200. Pay by M-Pesa or PayPal.",
    path:        "/services",
    keywords:    [
      "professional cv writing kenya",
      "ats cv kenya",
      "cover letter kenya",
      "linkedin optimization kenya",
      "career services kenya",
      "sop writing kenya",
      "interview coaching kenya",
    ],
  });

  const [activeCategory, setActiveCategory] = useState("All");
  const [bookingOpen, setBookingOpen] = useState(false);
  const [paying, setPaying] = useState<string | null>(null);
  const [, navigate] = useLocation();

  // 2026-08 (Tony's "expose pricing on landing" push): when the user arrives
  // from a landing-page service card, the URL carries ?highlight=<slug>.
  // We remember it, scroll to that card once services load, and pulse-
  // highlight it so the user doesn't have to hunt for the same product
  // they just clicked. Cleared from state after the effect fires once so
  // it doesn't re-trigger on category switches.
  const [highlightSlug, setHighlightSlug] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const params = new URLSearchParams(window.location.search);
    return params.get("highlight");
  });
  const { toast } = useToast();

  // Services that use the new unified upload → pay → AI → download flow.
  // For these, redirect to /services/order/:slug instead of calling /api/pay
  // directly — the order page handles file upload, payment, and download.
  //
  // 2026-10 (Tony: "someone paid for assisted-apply and got nothing") —
  // CRITICAL FIX: assisted_apply_lite / assisted_apply / guided_apply were
  // MISSING from this set, so clicking "Get Started" routed through the
  // legacy /api/pay flow which charges M-Pesa but never creates a
  // service_orders row, so processOrder (the AI step that actually builds
  // the 5 application kits) was never fired. The user got the "Preparing
  // your 5 application kits" notification forever but no delivery. These
  // slugs MUST route through /services/order/:slug so the CV upload →
  // payment → processOrder pipeline actually runs.
  // 2026-10 (Tony: audit after Saidi's stuck Assisted Apply order).
  // Any service that has a non-empty `systemPrompt` in the server's
  // SERVICE_CATALOG (server/service-order-routes.ts) is an AI-delivered
  // product and MUST be in this set — otherwise clicking "Get Started"
  // routes through /api/pay (STK push only) which charges M-Pesa but
  // never fires processOrder, leaving the customer with the "we're
  // preparing it" notification forever and no actual delivery.
  //
  // DO NOT add here:
  //   - Human-serviced slugs (ielts_prep, visa_guidance, job_pack_5,
  //     employer_verification, pre_departure_pack) — those use /api/pay
  //     + a delivery.ts case that honestly says "our team will contact
  //     you" instead of pretending AI is coming.
  //   - work_permit_*_pro (empty systemPrompt — intentionally manual
  //     "full hand-holding" service).
  //   - Hub products (hub_vault_monthly, hub_visa_concierge) which have
  //     their own in-hub purchase flow, not /services.
  const AI_DELIVERY_SLUGS = new Set([
    // CV + application writing
    "cv_fix_lite",
    "ats_cv_optimization",
    "cv_rewrite",
    "cover_letter",
    "sop_writing",
    "motivation_letter",
    "linkedin_optimization",
    "interview_coaching",
    "ats_cover_bundle",
    "interview_prep_pack",   // ← added 2026-10 (was silently broken)
    "contract_review",       // ← added 2026-10
    "application_tracking",  // ← added 2026-10
    "deadline_alerts",       // ← added 2026-10
    // Apply flows
    "assisted_apply_lite",   // ← added 2026-10 (Saidi's stuck order)
    "assisted_apply",        // ← added 2026-10
    "guided_apply",          // ← added 2026-10
    // Visa / work permit guides (light + mid tiers have real AI
    // generation; pro tier is intentionally human-delivered)
    "visit_visa_kit",                                          // ← added 2026-10
    "work_permit_uk_light", "work_permit_uk_mid",              // ← added 2026-10
    "work_permit_uae_light", "work_permit_uae_mid",            // ← added 2026-10
    "work_permit_saudi_light", "work_permit_saudi_mid",        // ← added 2026-10
    "work_permit_canada_light", "work_permit_canada_mid",      // ← added 2026-10
    "work_permit_qatar_light", "work_permit_qatar_mid",        // ← added 2026-10
    // Hub (one-shot unlock, has AI generation)
    "hub_score_unlock",      // ← added 2026-10
  ]);

  // 2026-07 (production fix): free tools have no payment — they navigate
  // to their own standalone client route. Without this map, clicking "Use
  // Free" on CV Health Check fell through to /api/pay which requires
  // amount+service_id and threw "Payment failed" on FREE services.
  // Any free tile with a slug in this map routes correctly.
  const FREE_TOOL_ROUTES: Record<string, string> = {
    cv_check:            "/tools/ats-cv-checker",
    visa_check:          "/tools/visa-check",
    offer_check:         "/tools/offer-check",
    offer_letter_check:  "/tools/offer-check",
    ielts_verify:        "/tools/ielts-verify",
    ielts_check:         "/tools/ielts-verify",
    job_scam_checker:    "/tools/job-scam-checker",
    scam_check:          "/tools/job-scam-checker",
    job_match:           "/tools/job-match",
    interview_practice:  "/tools/interview-practice",
    job_application_assistant: "/tools/job-application-assistant",
    visa_sponsorship_jobs: "/dashboard#job-destinations",
    auto_apply:          "/tools/auto-apply",
    bulk_agency_verify:  "/tools/bulk-agency-verify",
    cv_templates:        "/tools/cv-templates",
    write_from_scratch:  "/tools/write-from-scratch",
    write_cv:            "/tools/write-from-scratch?type=cv",
    write_cover_letter:  "/tools/write-from-scratch?type=cover_letter",
  };

  const { user } = useAuth();

  async function startPayment(service: Service) {
    trackServerEvent("click_service", { serviceId: service.id });

    // Route AI-delivered services through the new unified order flow
    const slug = (service.code ?? service.slug ?? service.id ?? "").toLowerCase();

    // 2026-07 (production fix): FREE tools have no payment — they route to
    // their standalone client page. Runs BEFORE the paid-flow checks so
    // "Use Free" never hits /api/pay (which requires amount+service_id
    // and would return "Payment failed" on any KES-0 service).
    if (service.price === 0 || FREE_TOOL_ROUTES[slug]) {
      const dest = FREE_TOOL_ROUTES[slug];
      if (dest) {
        navigate(dest);
        return;
      }
      // Free tool without a registered client route — fall back to /tools
      navigate("/tools");
      return;
    }

    // 2026-08 (Tony's anonymous-checkout directive): drop ALL auth gates on
    // career-service order clicks. Anonymous users go STRAIGHT to the order
    // page — no signup, no login modal, no redirect. The order page collects
    // name/email/phone at checkout and delivers via email magic-link. The
    // old "redirect to landing?redirect=…" flow killed conversion by making
    // people sign up before they even knew if the service could help them.
    //
    // Auth is still required for the LEGACY /api/pay flow below (non-AI
    // services like consultations that need order-history routing). AI-
    // delivered career services (CV Revamp, Cover Letter, SOP, etc.) hit
    // the new guest-friendly /api/services/order/:slug endpoint via the
    // navigate() call further down.

    // 2026-07: LinkedIn Optimization is now a premium Pro-tier LIVE workspace,
    // not a one-shot order. The workspace itself handles the Pro gate (or
    // redirects Free users to /pricing), so we can drop them straight in.
    if (slug === "linkedin_optimization") {
      navigate("/tools/linkedin-optimize");
      return;
    }

    if (AI_DELIVERY_SLUGS.has(slug)) {
      navigate(`/services/order/${slug}`);
      return;
    }

    setPaying(service.id);
    try {
      // Resolve the canonical price via the pricing engine before initiating payment.
      // This applies country PPP adjustments and any active promo codes.
      // Falls back to service.price if the service has no matching plan entry.
      const priceRes = await fetch("/api/price", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId: service.id }),
      });
      const pricing = priceRes.ok ? await priceRes.json() : null;
      const amount = typeof pricing?.finalPrice === "number" ? pricing.finalPrice : service.price;

      const csrfToken = await fetchCsrfToken();
      const res = await fetch("/api/pay", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
        },
        body: JSON.stringify({
          amount,
          service_id: service.id,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        if (data.code === "NO_PHONE") {
          toast({
            title: "Phone number required",
            description: "Please add your M-Pesa number in your profile first.",
            variant: "destructive",
          });
          navigate("/profile");
          return;
        }
        if (res.status === 403) {
          // Stale CSRF token — clear cache so next attempt fetches a fresh one
          clearCsrfToken();
          toast({
            title: "Security token refreshed",
            description: "Please tap 'Get Started' once more to continue.",
            variant: "destructive",
          });
          return;
        }
        if (data.code === "SESSION_EXPIRED" || data.code === "UNAUTHENTICATED" || res.status === 401) {
          // 2026-06 TRUST FIX: don't kick the user to /auth on the FIRST 401 —
          // transient 401s happen when the user has just refreshed the page
          // or the session row was missed by a single query. Instead:
          //   1. Try to refresh the session in the background
          //   2. Show a friendly retry toast, do NOT navigate away
          // The user can tap 'Get Started' again and it'll work. If their
          // session is truly dead, they'll see the same toast a second time
          // and can manually navigate to sign in.
          clearCsrfToken();
          try {
            await fetch("/api/auth/user", { credentials: "include" });
          } catch {}
          toast({
            title: "Quick refresh — tap again",
            description: "Just refreshing your session. Tap 'Get Started' once more.",
          });
          return;
        }
        toast({ title: "Payment failed", description: data.message, variant: "destructive" });
        return;
      }

      toast({
        title: "✅ STK push sent",
        description: data.message,
      });

      // Navigate to service-order to show the waiting / confirmation UI
      navigate(`/service-order/${service.id}?paymentId=${data.paymentId}`);
    } catch {
      toast({ title: "Network error", description: "Could not reach the server. Please try again.", variant: "destructive" });
    } finally {
      setPaying(null);
    }
  }

  const { data: services, isLoading, isError, refetch } = useQuery<Service[]>({
    queryKey:        ["/api/services"],
    queryFn:         loadServices,
    placeholderData: getCachedServices() ?? undefined,
    staleTime:       0,
    retry:           2,
  });

  // 2026-08 (Tony's "expose pricing on landing" push): once the services
  // load, look for the ?highlight=<slug> from the landing card the user
  // clicked. Scroll it into view, pulse-highlight for 3 seconds, then
  // clean the URL. Matches by code/slug so it survives DB rename churn.
  useEffect(() => {
    if (!highlightSlug || !services || services.length === 0) return;
    const target = services.find(
      (s: any) => (s.code ?? s.slug ?? s.id ?? "").toLowerCase() === highlightSlug.toLowerCase(),
    );
    if (!target) return;
    // Auto-open the correct category tab if the service is in a specific one
    if (target.category && activeCategory !== "All" && activeCategory !== target.category) {
      setActiveCategory(target.category);
    }
    // Wait one paint so the card is in the DOM
    const t = setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-testid="card-service-${target.id}"]`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.classList.add("ring-4", "ring-purple-400", "ring-offset-2", "shadow-2xl");
        setTimeout(() => {
          el.classList.remove("ring-4", "ring-purple-400", "ring-offset-2", "shadow-2xl");
        }, 3500);
      }
      // Strip ?highlight from URL so a page reload doesn't re-fire
      const url = new URL(window.location.href);
      url.searchParams.delete("highlight");
      window.history.replaceState({}, "", url.pathname + (url.search || ""));
      setHighlightSlug(null);
    }, 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [services, highlightSlug]);

  // Storefront list = live services + the two Write-from-Scratch products,
  // in display order (retired services are already filtered out server-side).
  const allServices: Service[] = services
    ? [...services.filter((s) => !WRITE_FROM_SCRATCH_CARDS.some((w) => w.code === s.code)), ...WRITE_FROM_SCRATCH_CARDS]
        .sort((a, b) => (a.price === 0 ? -1 : 0) - (b.price === 0 ? -1 : 0) || (a.order ?? 0) - (b.order ?? 0))
    : [];
  // Only show category tabs that actually have services; hide the row when
  // everything sits in one category.
  const visibleCategories = CATEGORIES.filter(
    (c) => c.key === "All" || allServices.some((s) => s.category === c.key),
  );

  const filtered = allServices.filter(
    (s) => s && s.code && s.name && s.category &&
      (activeCategory === "All" || s.category === activeCategory)
  );

  const subscriptionServices = filtered.filter((s) => s.isSubscription);
  const oneTimeServices = filtered.filter((s) => !s.isSubscription);

  function renderCard(service: Service) {
    const Icon = SERVICE_ICONS[service.name] || FileEdit;
    const badge = service.badge ? BADGE_CONFIG[service.badge] : null;
    const BadgeIcon = badge?.icon;
    const sla = getServiceSLA(service.name);
    const features: string[] = Array.isArray(service.features)
      ? (service.features as string[])
      : [];

    return (
      <Card
        key={service.id}
        data-testid={`card-service-${service.id}`}
        className="flex flex-col border hover:shadow-md transition-shadow duration-200"
      >
        <CardContent className="p-5 flex flex-col flex-1">
          <div className="flex items-start justify-between mb-3">
            <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
              <Icon className="h-5 w-5 text-primary" />
            </div>
            {badge && (
              <span
                className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full border ${badge.className}`}
              >
                {BadgeIcon && <BadgeIcon className="h-3 w-3" />}
                {badge.label}
              </span>
            )}
          </div>

          <h3 className="font-semibold text-base mb-1 leading-snug">{service.name}</h3>
          <p className="text-sm text-muted-foreground mb-3 leading-relaxed line-clamp-2">
            {service.description}
          </p>

          {features.length > 0 && (
            <ul className="space-y-1 mb-4 flex-1">
              {features.slice(0, 5).map((f, i) => (
                <li key={i} className="flex items-start gap-2 text-xs text-muted-foreground">
                  <Check className="h-3 w-3 text-primary mt-0.5 flex-shrink-0" />
                  <span>{f}</span>
                </li>
              ))}
            </ul>
          )}

          {/* Risk-reversal guarantee — visible on every premium service (≥ KES 1,000).
              Triples conversions on higher-ticket items because price-skeptical
              Kenyans need to see the platform stand behind the promise. */}
          {service.price >= 1000 && !service.isSubscription && (
            <div className="mb-3 flex items-center gap-2 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-lg px-2.5 py-1.5">
              <ShieldCheck className="h-3.5 w-3.5 flex-shrink-0" />
              <span><strong>30-day callback guarantee</strong> — full refund if no interview callback</span>
            </div>
          )}

          <div className="mt-auto pt-3 border-t space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className={`text-xl font-bold ${service.price === 0 ? "text-green-600 dark:text-green-400" : "text-foreground"}`}>
                  {formatPrice(service.price, service.isSubscription, service.subscriptionPeriod)}
                </div>
                <div className="text-xs text-muted-foreground">
                  {service.price === 0
                    ? "No payment required"
                    : service.isSubscription
                    ? "Recurring subscription · cancel anytime"
                    : "⚡ Instant AI Delivery"}
                </div>
              </div>
              {service.isSubscription ? (
                <Badge variant="secondary" className="text-xs">Subscribe</Badge>
              ) : null}
            </div>
            <Button
              className="w-full"
              variant={service.price === 0 ? "outline" : "default"}
              data-testid={`button-service-${service.id}`}
              disabled={paying === service.id}
              onClick={() => startPayment(service)}
            >
              {paying === service.id
                ? "Sending STK push…"
                : service.price === 0
                ? "Use Free"
                : service.isSubscription
                ? "Subscribe Now"
                : "Get Started"}
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-50 bg-background/80 backdrop-blur-md border-b">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center h-16 gap-4">
            <Link href="/">
              <Button variant="ghost" size="icon" data-testid="button-back">
                <ArrowLeft className="h-5 w-5" />
              </Button>
            </Link>
            <div className="flex items-center gap-2">
              <Globe className="h-6 w-6 text-primary" />
              <span className="font-semibold text-lg">Career Services</span>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24">
        {/* Conversion banners */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-8">
          <div className="flex items-center gap-3 bg-primary/5 border border-primary/20 rounded-xl px-4 py-3">
            <span className="text-2xl">🔥</span>
            <div>
              <p className="font-semibold text-sm">Start with just Ksh 200</p>
              <p className="text-xs text-muted-foreground">No hidden charges</p>
            </div>
          </div>
          <div className="flex items-center gap-3 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800 rounded-xl px-4 py-3">
            <span className="text-2xl">🚀</span>
            <div>
              <p className="font-semibold text-sm">No agents. Apply yourself.</p>
              <p className="text-xs text-muted-foreground">You stay in control</p>
            </div>
          </div>
          <div className="flex items-center gap-3 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-xl px-4 py-3">
            <span className="text-2xl">💯</span>
            <div>
              <p className="font-semibold text-sm">Trusted by Kenyan job seekers</p>
              <p className="text-xs text-muted-foreground">Affordable for every Kenyan</p>
            </div>
          </div>
        </div>

        <div className="mb-8 text-center">
          <h1 className="text-3xl font-serif font-bold mb-3">
            The bits we'll handle for you.
          </h1>
          <p className="text-muted-foreground max-w-2xl mx-auto text-base">
            CV, cover letter, motivation letter, personal statement — pick what you
            need, we'll do it the way we'd do it for our own family. Mandazi-level
            pricing. No hidden fees.
          </p>
        </div>

        {visibleCategories.length > 2 && (
        <div className="flex gap-2 overflow-x-auto pb-2 mb-8 scrollbar-hide">
          {visibleCategories.map((cat) => {
            const count = cat.key === "All"
              ? allServices.length
              : allServices.filter((s) => s.category === cat.key).length;
            return (
              <button
                key={cat.key}
                onClick={() => setActiveCategory(cat.key)}
                data-testid={`tab-category-${cat.key}`}
                className={`flex-shrink-0 px-4 py-2 rounded-full text-sm font-medium border transition-colors duration-150 ${
                  activeCategory === cat.key
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-background text-muted-foreground border-border hover:border-primary/50"
                }`}
              >
                {cat.label} {!isLoading && <span className="opacity-60">({count})</span>}
              </button>
            );
          })}
        </div>
        )}

        {isError ? (
          <div className="flex flex-col items-center justify-center py-20 gap-4">
            <div className="h-14 w-14 rounded-full bg-destructive/10 flex items-center justify-center">
              <AlertCircle className="h-7 w-7 text-destructive" />
            </div>
            <div className="text-center">
              <p className="font-semibold text-base mb-1">Could not load services</p>
              <p className="text-sm text-muted-foreground mb-4">Check your connection and try again.</p>
              <Button
                variant="outline"
                onClick={() => { clearServicesCache(); refetch(); }}
                data-testid="button-retry-services"
              >
                <RotateCcw className="h-4 w-4 mr-2" />
                Retry
              </Button>
            </div>
          </div>
        ) : isLoading ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {Array.from({ length: 6 }).map((_, i) => <ServiceCardSkeleton key={i} />)}
          </div>
        ) : (
          <>
            {oneTimeServices.length > 0 && (
              <section className="mb-10">
                {activeCategory === "All" && (
                  <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
                    <Briefcase className="h-5 w-5 text-primary" />
                    One-Time Services
                  </h2>
                )}
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
                  {oneTimeServices.map(renderCard)}
                </div>
              </section>
            )}

            {subscriptionServices.length > 0 && (
              <section>
                {activeCategory === "All" && (
                  <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
                    <RefreshCw className="h-5 w-5 text-primary" />
                    Monthly Subscriptions
                  </h2>
                )}
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
                  {subscriptionServices.map(renderCard)}
                </div>
              </section>
            )}
          </>
        )}
      </main>

      <ConsultationBookingModal open={bookingOpen} onOpenChange={setBookingOpen} />
    </div>
  );
}
