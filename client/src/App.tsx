import { Switch, Route, useLocation } from "wouter";
import { ContinuePurchaseBanner } from "@/components/continue-purchase-banner";
import { PlayPurchaseGate } from "@/components/play-purchase-gate";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { JobUnlockHost } from "@/components/job-unlock-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuth } from "@/hooks/use-auth";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { BottomNav } from "@/components/bottom-nav";
import { NetworkStatus } from "@/components/network-status";
import { AccessibilityProvider } from "@/contexts/accessibility-context";
import { AgeVerificationGate } from "@/components/age-verification-gate";
import { DataConsentBanner } from "@/components/data-consent-banner";
import { UpgradeModalProvider } from "@/contexts/upgrade-modal-context";
import { UpgradeModal } from "@/components/upgrade-modal";
import "@/lib/i18n";
import { AdminQuickPanel } from "@/components/admin-quick-panel";
import { FirebaseConnectionBanner } from "@/components/firebase-connection-banner";
import { SessionGuard } from "@/components/session-guard";
import { ErrorBoundary } from "@/components/error-boundary";
import { lazy, Suspense, ComponentType, useEffect, useRef, useState } from "react";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import { prefetchCriticalData } from "./lib/queryClient";
import { startServicesPriceWatcher } from "@/lib/services";
import { useHeartbeat } from "@/hooks/use-heartbeat";
import { useBehaviorTracker } from "@/hooks/use-behavior-tracker";
import { LiveActivityFeed } from "@/components/live-activity-feed";
import { InstallAppPrompt } from "@/components/install-app-prompt";
import { GlobalBackButton } from "@/components/global-back-button";
import GlobalPlanListener from "@/components/global-plan-listener";
import { EmailVerifyBanner } from "@/components/email-verify-banner";

// =============================================================================
// PERFORMANCE: Lazy load ALL pages for code splitting
//
// 2026-06 main-bundle slim-down: the previous setup eagerly imported Landing,
// AdminRevenue, AdminRevenueLive and NanjilaChatWidget — pushing the main
// bundle to ~1.5 MB / 470 KB gzipped. Now ALL non-critical UI is lazy,
// including:
//   - Landing (first-time visitor only, gets prefetched on idle anyway)
//   - AdminRevenue + AdminRevenueLive (admin-only pages)
//   - NanjilaChatWidget (loads after first interaction, not on first paint)
// =============================================================================

// Lazy load Landing — it's the home page but we prefetch it on idle so
// returning visitors still get instant render. First-time visitors pay one
// chunk download but save 200+ KB on the main bundle.
const Landing = lazyWithRetry(() => import("@/pages/landing"));

// Lazy load admin pages — only ever loaded by admins on /admin/* routes.
const AdminRevenue = lazyWithRetry(() => import("@/pages/admin/revenue"));
const AdminRevenueLive = lazyWithRetry(() => import("@/pages/admin/revenue-live"));

// Lazy load Nanjila chat widget — defer to after first interaction so first
// paint isn't blocked by the AI widget code.
const NanjilaChatWidget = lazyWithRetry(() => import("@/components/NanjilaChatWidget"));

// Lazy load all other pages with meaningful chunk names
const Dashboard = lazyWithRetry(() => import("@/pages/dashboard"));
const Pricing = lazyWithRetry(() => import("@/pages/pricing"));
const Payment = lazyWithRetry(() => import("@/pages/payment"));
const Country = lazyWithRetry(() => import("@/pages/country"));
const GlobalOpportunities = lazyWithRetry(() => import("@/pages/global-opportunities"));
const Services = lazyWithRetry(() => import("@/pages/services"));
const NeaAgencies = lazyWithRetry(() => import("@/pages/nea-agencies"));
const AgenciesMarketplace = lazyWithRetry(() => import("@/pages/agencies"));
// 2026-07: Job Scout feature — scouts pay KES 200 to list direct job leads.
const ScoutJobsIndex  = lazyWithRetry(() => import("@/pages/scout-jobs/index"));
const ScoutJobDetail  = lazyWithRetry(() => import("@/pages/scout-jobs/detail"));
const ScoutJobPost    = lazyWithRetry(() => import("@/pages/scout-jobs/post"));
// 2026-07: LinkedIn Profile Optimizer — Pro-tier premium AI workspace.
const LinkedinOptimize = lazyWithRetry(() => import("@/pages/tools/linkedin-optimize"));
// 2026-07: Viral share loop — public /share/:token landing page.
const SharePage = lazyWithRetry(() => import("@/pages/share"));
// 2026-07: Community Fraud Intelligence — public agency profile page.
const AgencyReported = lazyWithRetry(() => import("@/pages/agency-reported"));
// 2026-07: Community Fraud Intelligence — searchable directory of REPORTED
// agencies (not the licensed NEA agencies list at /agencies). Only publishes
// agencies with at least one moderator-approved report.
const AgenciesReportedIndex = lazyWithRetry(() => import("@/pages/agencies-reported-index"));
const AgencyProfilePage = lazyWithRetry(() => import("@/pages/agency-profile"));
const Profile = lazyWithRetry(() => import("@/pages/profile"));
const AgencyPortal = lazyWithRetry(() => import("@/pages/agency-portal"));
const ServiceOrderPage = lazyWithRetry(() => import("@/pages/service-order"));
const MyOrders = lazyWithRetry(() => import("@/pages/my-orders"));
const MyAccountPage = lazyWithRetry(() => import("@/pages/my-account"));
const OrderDetail = lazyWithRetry(() => import("@/pages/order-detail"));
const StudentVisas = lazyWithRetry(() => import("@/pages/student-visas"));
const PassportApplication = lazyWithRetry(() => import("@/pages/passport-application"));
const GoodConduct = lazyWithRetry(() => import("@/pages/good-conduct"));
const TaxComplianceCertificate = lazyWithRetry(() => import("@/pages/tax-compliance-certificate"));
const HelbClearance = lazyWithRetry(() => import("@/pages/helb-clearance"));
const BirthCertificate = lazyWithRetry(() => import("@/pages/birth-certificate"));
const Community = lazyWithRetry(() => import("@/pages/community"));
const AssistedApply = lazyWithRetry(() => import("@/pages/assisted-apply"));
const ApplicationTracker = lazyWithRetry(() => import("@/pages/application-tracker"));
const IeltsPrepHub = lazyWithRetry(() => import("@/pages/ielts-prep"));
const IeltsWriting = lazyWithRetry(() => import("@/pages/ielts-writing"));
const IeltsReadingTest = lazyWithRetry(() => import("@/pages/ielts-reading-test"));
const PrivacyPolicy = lazyWithRetry(() => import("@/pages/privacy-policy"));
const TermsOfService = lazyWithRetry(() => import("@/pages/terms-of-service"));
const RefundPolicy = lazyWithRetry(() => import("@/pages/refund-policy"));
const VerifyUs = lazyWithRetry(() => import("@/pages/verify-us"));
const GuidesIndex = lazyWithRetry(() => import("@/pages/guides/guides-index"));
const GuidePage = lazyWithRetry(() => import("@/pages/guides/guide-page"));
const AboutPage = lazyWithRetry(() => import("@/pages/about"));
const ContactPage = lazyWithRetry(() => import("@/pages/contact"));
const FAQPage = lazyWithRetry(() => import("@/pages/faq"));
const Referrals = lazyWithRetry(() => import("@/pages/referrals"));
const ReferralTerms = lazyWithRetry(() => import("@/pages/referral-terms"));
const CareerMatch = lazyWithRetry(() => import("@/pages/career-match"));
const ReportAbuse = lazyWithRetry(() => import("@/pages/report-abuse"));
const LegalDisclaimer = lazyWithRetry(() => import("@/pages/legal-disclaimer"));
const DataSafety = lazyWithRetry(() => import("@/pages/data-safety"));
const Verify = lazyWithRetry(() => import("@/pages/verify"));
const AgencyMap = lazyWithRetry(() => import("@/pages/agency-map"));
const ComplianceIndex = lazyWithRetry(() => import("@/pages/compliance-index"));
const CertificateVerify = lazyWithRetry(() => import("@/pages/certificate-verify"));
const ScamLookup = lazyWithRetry(() => import("@/pages/scam-lookup"));
const ReportFraud = lazyWithRetry(() => import("@/pages/report-fraud"));
const ReportScam = lazyWithRetry(() => import("@/pages/report-scam"));
const ScamWall = lazyWithRetry(() => import("@/pages/scam-wall"));
const ScamWallReport = lazyWithRetry(() => import("@/pages/scam-wall-report"));
// 2026-09 (Phase 1 of the "Direct Hire Exchange" concept): Employer
// Reputation Layer — a public, worker-authored rating system for overseas
// EMPLOYERS, distinct from /agencies (which rates NEA-licensed recruitment
// agencies). Crowd-sourced directory + reviews, no licensing exposure.
const EmployersDirectory = lazyWithRetry(() => import("@/pages/employers"));
const EmployerProfile = lazyWithRetry(() => import("@/pages/employer-profile"));
const MyVerifiedProfile = lazyWithRetry(() => import("@/pages/my-verified-profile"));
const VerifiedProfilePublic = lazyWithRetry(() => import("@/pages/verified-profile"));
// Direct Hire Exchange — Phase 3: Success-Fee Marketplace (fee collection NOT implemented)
const DirectHireJobsIndex = lazyWithRetry(() => import("@/pages/direct-hire/index"));
const DirectHireJobDetail = lazyWithRetry(() => import("@/pages/direct-hire/detail"));
const DirectHireMyApplications = lazyWithRetry(() => import("@/pages/direct-hire/my-applications"));
const DirectHireEmployerRegister = lazyWithRetry(() => import("@/pages/direct-hire/employer-register"));
const DirectHireEmployerDashboard = lazyWithRetry(() => import("@/pages/direct-hire/employer-dashboard"));
const DirectHireEmployerListing = lazyWithRetry(() => import("@/pages/direct-hire/employer-listing"));
const DirectHireAdmin = lazyWithRetry(() => import("@/pages/admin/direct-hire"));
const GreenCard = lazyWithRetry(() => import("@/pages/green-card"));
const VisaGuides = lazyWithRetry(() => import("@/pages/visa-guides"));
// 2026-08 RESTORED (Tony's directive): visit/tourist visa page brought back.
// Users get a single page listing every country we cover with clear
// "Apply here" links to the official embassy / VFS / e-visa portal for
// each. Top-of-funnel SEO play — anonymous visitors welcome, no auth
// required.
const VisitVisas = lazyWithRetry(() => import("@/pages/visit-visas"));
const VisitVisaDetail = lazyWithRetry(() => import("@/pages/visit-visa-detail"));
const VisitVisaRequest = lazyWithRetry(() => import("@/pages/visit-visa-request"));
const VisitVisaCheck = lazyWithRetry(() => import("@/pages/visit-visa-check"));
const VisitVisaTerms = lazyWithRetry(() => import("@/pages/visit-visa-terms"));
const VisitVisaCases = lazyWithRetry(() => import("@/pages/visit-visa-cases"));
const AdminVisitVisas = lazyWithRetry(() => import("@/pages/admin/visit-visas"));
// 2026-08 SEO push: blog for long-tail keyword targeting. Public routes.
const BlogIndex = lazyWithRetry(() => import("@/pages/blog/blog-index"));
const BlogPost  = lazyWithRetry(() => import("@/pages/blog/blog-post"));
// 2026-08 (Tony's "Google AI Overview called us a scam" fix): dedicated
// trust/verification page. First-party content Google can prefer over the
// third-party "scam exposer" Instagram posts currently being scraped.
const TrustPage = lazyWithRetry(() => import("@/pages/trust"));
// 2026-08 (Tony's "wild ideas #1"): AutoApply Agent — AI that hunts jobs
// overnight. Signed-in only (agent config + inbox belongs to a user).
const AutoApplyPage = lazyWithRetry(() => import("@/pages/autoapply"));
const VisaCountry = lazyWithRetry(() => import("@/pages/visa-country"));
const VisaAssistant = lazyWithRetry(() => import("@/pages/visa-assistant"));
const UploadCV = lazyWithRetry(() => import("@/pages/upload-cv"));
const AutoApply = lazyWithRetry(() => import("@/pages/tools/auto-apply"));
const InterviewPractice = lazyWithRetry(() => import("@/pages/tools/interview-practice"));
const ErrorRoute = lazyWithRetry(() => import("@/pages/error"));
const MyPayments = lazyWithRetry(() => import("@/pages/my-payments"));
const PayPage = lazyWithRetry(() => import("@/pages/pay"));
const MyDocuments = lazyWithRetry(() => import("@/pages/my-documents"));
const MyOverview = lazyWithRetry(() => import("@/pages/my-overview"));
// 2026-08 Phase 3: MY CAREER dashboard — consolidates applications, CV scores,
// interviews, offers, countries applied to.
const MyCareer = lazyWithRetry(() => import("@/pages/my-career"));
const AccountVerify = lazyWithRetry(() => import("@/pages/account-verify"));
// 2026-06: self-service payment + plan diagnostic — recovers paid-but-free users
const AccountPaymentStatus = lazyWithRetry(() => import("@/pages/account-payment-status"));
// 2026-06: Kenya Careers Phase 1 — local-employer recruitment portal (isolated
// from overseas-jobs / payments / subscriptions)
const KenyaCareers    = lazyWithRetry(() => import("@/pages/kenya-jobs-marketplace")); // 2026-11: "Find Jobs Near You"; classic page via ?classic=1 / ?institution=school
const KenyaCareersJob = lazyWithRetry(() => import("@/pages/kenya-careers-job"));
const KenyaCareersMyApplications = lazyWithRetry(() => import("@/pages/kenya-careers-my-applications"));
const KenyaCareersAdmin = lazyWithRetry(() => import("@/pages/admin/kenya-careers-admin"));
const AdminBroadcast = lazyWithRetry(() => import("@/pages/admin/broadcast"));
// 2026-08: live NEA sync admin panel — trigger auto-fetch, paste NEA export,
// view sync history. Admin-only endpoints; the page shows permission errors
// to non-admins.
const AdminNEASync = lazyWithRetry(() => import("@/pages/admin/nea-sync"));
const IeltsInterestAdmin = lazyWithRetry(() => import("@/pages/admin/ielts-interest"));
const KenyaCareersCompany = lazyWithRetry(() => import("@/pages/kenya-careers-company"));
const KenyaCareersEmployers = lazyWithRetry(() => import("@/pages/kenya-careers-employers"));
// Kazi Karibu — individual-employer job postings (Phase 1)
// docs/kazi-karibu/STRATEGY.md
const KaziKaribu        = lazyWithRetry(() => import("@/pages/kazi-karibu"));
const KaziKaribuBrowse  = lazyWithRetry(() => import("@/pages/kazi-karibu-browse"));
const KaziKaribuJob     = lazyWithRetry(() => import("@/pages/kazi-karibu-job"));
const KaziKaribuPost    = lazyWithRetry(() => import("@/pages/kazi-karibu-post"));
const KaziKaribuMyPosts = lazyWithRetry(() => import("@/pages/kazi-karibu-my-posts"));
const KaziKaribuMyInterests = lazyWithRetry(() => import("@/pages/kazi-karibu-my-interests"));
// Phase 4 employer portal — dashboard, manage, register
const EmployerDashboard = lazyWithRetry(() => import("@/pages/employer/employer-dashboard"));
const EmployerManage = lazyWithRetry(() => import("@/pages/employer/employer-manage"));
const EmployerRegisterCompany = lazyWithRetry(() => import("@/pages/employer/employer-register-company"));
// 2026-10: schools hiring teachers via Kenya Careers
const EmployerRegisterSchool = lazyWithRetry(() => import("@/pages/employer/employer-register-school"));
const SchoolsHireTeachers = lazyWithRetry(() => import("@/pages/schools-hire-teachers"));
const ServiceOrderFlow = lazyWithRetry(() => import("@/pages/service-order-flow"));
// 2026-08 (Tony's anonymous-checkout): magic-link download page for guest orders.
const DownloadMagic = lazyWithRetry(() => import("@/pages/download-magic"));
const LoginPage = lazyWithRetry(() => import("@/pages/login"));
const SignupPage = lazyWithRetry(() => import("@/pages/signup"));
const ForgotPassword = lazyWithRetry(() => import("@/pages/forgot-password"));
const ResetPassword = lazyWithRetry(() => import("@/pages/reset-password"));
const SharedDocument = lazyWithRetry(() => import("@/pages/shared-document"));
const Forum = lazyWithRetry(() => import("@/pages/forum"));
const NotFound = lazyWithRetry(() => import("@/pages/not-found"));

// Admin pages - heavy bundle, only loaded when needed
const AdminDashboard = lazyWithRetry(() => import("@/pages/AdminDashboard"));
const AdminMainIndex = lazyWithRetry(() => import("@/pages/admin/index"));
const AdminCountries = lazyWithRetry(() => import("@/pages/admin/countries"));
const AdminUsers = lazyWithRetry(() => import("@/pages/admin/users"));
const AdminPayments = lazyWithRetry(() => import("@/pages/admin/payments"));
const AdminManualUpgrade = lazyWithRetry(() => import("@/pages/admin/manual-upgrade"));
// 2026-06: email health + emergency resend (users report missing codes)
const AdminEmailHealth = lazyWithRetry(() => import("@/pages/admin/email-health"));
const AdminMpesaHealth = lazyWithRetry(() => import("@/pages/admin/mpesa-health"));
// 2026-06: one-click cleanup for users wrongly cross-granted access by a
// service payment (CV Fix Lite etc.). See server route comment for backstory.
const AdminPlanRecovery = lazyWithRetry(() => import("@/pages/admin/plan-recovery"));
const AdminFinance = lazyWithRetry(() => import("@/pages/admin/finance"));
const AdminVerifyX = lazyWithRetry(() => import("@/pages/admin/verifyx"));
const AdminIntelligence = lazyWithRetry(() => import("@/pages/admin/intelligence"));
const AdminNameGuard = lazyWithRetry(() => import("@/pages/admin/name-guard"));
const AdminKaziKaribu = lazyWithRetry(() => import("@/pages/admin/kazi-karibu"));
const AdminLocalJobs = lazyWithRetry(() => import("@/pages/admin/local-jobs"));
const AdminPlatformStats = lazyWithRetry(() => import("@/pages/admin/platform-stats"));
const AdminCvFunnel = lazyWithRetry(() => import("@/pages/admin/cv-funnel"));
const AdminVisitorAnalytics = lazyWithRetry(() => import("@/pages/admin/visitor-analytics"));
const AdminNanjilaVoice = lazyWithRetry(() => import("@/pages/admin/nanjila-voice"));
const JourneyPage = lazyWithRetry(() => import("@/pages/journey"));
const SalaryPage = lazyWithRetry(() => import("@/pages/salary"));
const InterviewPage = lazyWithRetry(() => import("@/pages/interview"));
const BookmarksPage = lazyWithRetry(() => import("@/pages/bookmarks"));
// 2026-06: /apply/:jobId pre-redirect prep page — wraps every "Apply" click
// with a friendly heads-up about third-party app prompts + auto-bookmarks
// the job so the user comes back to us between applications.
const CalculatorPage = lazyWithRetry(() => import("@/pages/calculator"));
// 2026-06 Canada Express Entry hub (production):
//   /canada       — overview, programs, fees, draws
//   /canada/crs   — working CRS calculator (official IRCC formula)
//   /canada/jobs  — verified Canadian job portals + NOC 2021 finder
const CanadaPage    = lazyWithRetry(() => import("@/pages/canada"));
const CanadaCrsPage = lazyWithRetry(() => import("@/pages/canada-crs"));
const CanadaJobsPage = lazyWithRetry(() => import("@/pages/canada-jobs"));
const AdminUnmatchedPayments = lazyWithRetry(() => import("@/pages/admin/unmatched-payments"));
const AdminServices = lazyWithRetry(() => import("@/pages/admin/services"));
const AdminAlerts = lazyWithRetry(() => import("@/pages/admin/alerts"));
const AdminAgencies = lazyWithRetry(() => import("@/pages/admin/agencies"));
const AdminAgencyClaims = lazyWithRetry(() => import("@/pages/admin/agency-claims"));
const AdminLicenseExpiry = lazyWithRetry(() => import("@/pages/admin/license-expiry"));
const AdminLicenseReminders = lazyWithRetry(() => import("@/pages/admin/license-reminders"));
const AdminExpiryHeatmap = lazyWithRetry(() => import("@/pages/admin/expiry-heatmap"));
const AdminAgencyAddOns = lazyWithRetry(() => import("@/pages/admin/agency-addons"));
const AdminServiceOrders = lazyWithRetry(() => import("@/pages/admin/service-orders"));
const AdminJobApplications = lazyWithRetry(() => import("@/pages/admin/job-applications"));
const AdminReviewDashboard = lazyWithRetry(() => import("@/pages/admin/review-dashboard"));
const AdminTrustDashboard = lazyWithRetry(() => import("@/pages/admin/trust-dashboard"));
const AdminPushNotifications = lazyWithRetry(() => import("@/pages/admin/push-notifications"));
const AdminSmsWhatsApp = lazyWithRetry(() => import("@/pages/admin/sms-whatsapp"));
const AdminAnalytics = lazyWithRetry(() => import("@/pages/admin/analytics"));
const AdminLogin = lazyWithRetry(() => import("@/pages/admin/login"));
const AdminReferrals = lazyWithRetry(() => import("@/pages/admin/referrals"));
const AdminConsultations = lazyWithRetry(() => import("@/pages/admin/consultations"));
const AdminGovernmentIntegrations = lazyWithRetry(() => import("@/pages/admin/government-integrations"));
const AdminPricing = lazyWithRetry(() => import("@/pages/admin/pricing"));
const AdminAgencyScores = lazyWithRetry(() => import("@/pages/admin/agency-scores"));
const AdminFraudDetection = lazyWithRetry(() => import("@/pages/admin/fraud-detection"));
const AdminScamReports = lazyWithRetry(() => import("@/pages/admin/scam-reports"));
const AdminComplianceMonitor = lazyWithRetry(() => import("@/pages/admin/compliance-monitor"));
const AdminSecurity = lazyWithRetry(() => import("@/pages/admin/security"));
const AdminRefunds = lazyWithRetry(() => import("@/pages/admin/refunds"));
const AdminPlans = lazyWithRetry(() => import("@/pages/admin/plans"));
const AdminLogs = lazyWithRetry(() => import("@/pages/admin/logs"));
const AdminFunnel = lazyWithRetry(() => import("@/pages/admin/funnel"));
const AdminSuccessStories = lazyWithRetry(() => import("@/pages/admin/success-stories"));
const AdminReportedAgencies = lazyWithRetry(() => import("@/pages/admin/reported-agencies"));
const AdminBookings = lazyWithRetry(() => import("@/pages/admin/bookings"));
const AdminAgencyRatings = lazyWithRetry(() => import("@/pages/admin/agency-ratings"));
const AdminPortalHealth = lazyWithRetry(() => import("@/pages/admin/portal-health"));
const AdminModeration = lazyWithRetry(() => import("@/pages/admin/moderation"));
const AdminSupabaseStats = lazyWithRetry(() => import("@/pages/admin/supabase-stats"));
const CommunityPortals = lazyWithRetry(() => import("@/pages/community-portals"));
const ToolsHub = lazyWithRetry(() => import("@/pages/tools/index"));
const ATSCVChecker = lazyWithRetry(() => import("@/pages/tools/ats-cv-checker"));
// 2026-09: CV Builder & Revamp — six-pass AI pipeline with score guarantee.
const CvAiBuilder = lazyWithRetry(() => import("@/pages/tools/cv-ai-builder"));
const JobScamChecker = lazyWithRetry(() => import("@/pages/tools/job-scam-checker"));
// 2026-11-29 (Tony): the static sample-jobs page is no longer promoted; old links
// (blog posts, bookmarks) go to the verified country portals instead.
function RedirectToDestinations() {
  if (typeof window !== "undefined") window.location.replace("/dashboard#job-destinations");
  return null;
}
// 2026-12-23 (audit): short addresses people type from ads/WhatsApp showed "Page not found".
function RedirectTo({ to }: { to: string }) {
  if (typeof window !== "undefined") window.location.replace(to);
  return null;
}
const CVTemplates = lazyWithRetry(() => import("@/pages/tools/cv-templates"));
const JobApplicationAssistant = lazyWithRetry(() => import("@/pages/tools/job-application-assistant"));
const ToolReport = lazyWithRetry(() => import("@/pages/tools/tool-report"));
const BulkAgencyVerify = lazyWithRetry(() => import("@/pages/tools/bulk-agency-verify"));
const VisaCheck = lazyWithRetry(() => import("@/pages/tools/visa-check"));
const OfferCheck = lazyWithRetry(() => import("@/pages/tools/offer-check"));
// 2026-07: IELTS Verifier — anti-scam tool that flags likely-fake TRFs.
const IeltsVerify = lazyWithRetry(() => import("@/pages/tools/ielts-verify"));
const WriteFromScratch = lazyWithRetry(() => import("@/pages/tools/write-from-scratch"));
const AdminErrorMonitor = lazyWithRetry(() => import("@/pages/admin/error-monitor"));

// =============================================================================
// Loading Components
// =============================================================================

function LoadingScreen() {
  const { t } = useTranslation();
  const [showReload, setShowReload] = useState(false);

  // After 4 s show an escape-hatch button — catches users on old cached bundles
  useEffect(() => {
    const t = setTimeout(() => setShowReload(true), 4000);
    return () => clearTimeout(t);
  }, []);

  return (
    <div 
      className="min-h-screen flex items-center justify-center bg-background"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div className="text-center space-y-4">
        <Loader2 className="h-8 w-8 animate-spin text-primary mx-auto" aria-hidden="true" />
        <p className="text-muted-foreground">{t("common.loading")}</p>
        {showReload && (
          <div className="space-y-2 pt-2">
            <p className="text-sm text-muted-foreground">Taking too long?</p>
            <button
              onClick={() => window.location.reload()}
              className="text-sm font-medium text-primary underline underline-offset-4 hover:opacity-80 transition-opacity"
              data-testid="button-reload-page"
            >
              Reload page
            </button>
          </div>
        )}
        <span className="sr-only">Loading application, please wait</span>
      </div>
    </div>
  );
}

function PageLoadingFallback() {
  return (
    <div 
      className="min-h-[50vh] flex items-center justify-center"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" />
      <span className="sr-only">Loading page content</span>
    </div>
  );
}

function SkipLink() {
  return (
    <a 
      href="#main-content" 
      className="skip-link sr-only-focusable"
      data-testid="link-skip-to-content"
    >
      Skip to main content
    </a>
  );
}

// Redirects unauthenticated users to the landing page with a return path
function ProtectedRedirect() {
  const [location, navigate] = useLocation();
  useEffect(() => {
    // The modal lives on the landing page. Send users to / with a
    // redirect= query param; landing.tsx's effect picks it up and opens
    // the login modal automatically.
    //
    // 2026-08 (Tony's "AutoApply lands on dashboard after login" fix):
    // ALSO save to localStorage as a belt-and-braces guarantee — App.tsx's
    // useEffect([user]) reads localStorage the moment the auth query flips
    // truthy, so if that effect wins the race against the modal's own
    // setTimeout navigate, the user still ends up on the intended page.
    if (location && location !== "/" && location !== "/dashboard") {
      try { localStorage.setItem("auth_redirect", location); } catch { /* private mode */ }
      navigate("/?redirect=" + encodeURIComponent(location), { replace: true });
    } else {
      navigate("/", { replace: true });
    }
  }, []);
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <Loader2 className="h-6 w-6 animate-spin text-primary" />
    </div>
  );
}

// Higher-order component to wrap lazy components with Suspense
// Preserves all route props (params, location) for wouter compatibility
function withSuspense<P extends object>(Component: ComponentType<P>) {
  return function SuspenseWrapper(props: P) {
    return (
      <Suspense fallback={<PageLoadingFallback />}>
        <Component {...props} />
      </Suspense>
    );
  };
}

// Pre-wrapped lazy components that preserve route params
const LazyDashboard = withSuspense(Dashboard);
// 2026-11 (overnight sweep): these three were routed as bare lazy() components
// with no Suspense boundary → React error #426 / "Just a small detour" page.
const LazyWErrorRoute = withSuspense(ErrorRoute);
const LazyWInterviewPractice = withSuspense(InterviewPractice);
const LazyPayment = withSuspense(Payment);
const LazyPricing = withSuspense(Pricing);
const LazyCountry = withSuspense(Country);
const LazyServices = withSuspense(Services);
const LazyNeaAgencies = withSuspense(NeaAgencies);
const LazyAgenciesMarketplace = withSuspense(AgenciesMarketplace);
const LazyAgencyProfilePage = withSuspense(AgencyProfilePage);
const LazyScoutJobsIndex    = withSuspense(ScoutJobsIndex);
const LazyScoutJobDetail    = withSuspense(ScoutJobDetail);
const LazyScoutJobPost      = withSuspense(ScoutJobPost);
const LazyLinkedinOptimize  = withSuspense(LinkedinOptimize);
const LazySharePage         = withSuspense(SharePage);
const LazyAgencyReported    = withSuspense(AgencyReported);
const LazyAgenciesReportedIndex = withSuspense(AgenciesReportedIndex);
const LazyProfile = withSuspense(Profile);
const LazyAgencyPortal = withSuspense(AgencyPortal);
const LazyServiceOrderPage = withSuspense(ServiceOrderPage);
const LazyMyOrders = withSuspense(MyOrders);
const LazyOrderDetail = withSuspense(OrderDetail);
const LazyStudentVisas = withSuspense(StudentVisas);
const LazyPassportApplication = withSuspense(PassportApplication);
const LazyGoodConduct = withSuspense(GoodConduct);
const LazyTaxComplianceCertificate = withSuspense(TaxComplianceCertificate);
const LazyHelbClearance = withSuspense(HelbClearance);
const LazyBirthCertificate = withSuspense(BirthCertificate);
const LazyCommunity = withSuspense(Community);
const LazyAssistedApply = withSuspense(AssistedApply);
const LazyApplicationTracker = withSuspense(ApplicationTracker);
const LazyIeltsPrepHub = withSuspense(IeltsPrepHub);
const LazyIeltsWriting = withSuspense(IeltsWriting);
const LazyIeltsReadingTest = withSuspense(IeltsReadingTest);
const LazyPrivacyPolicy = withSuspense(PrivacyPolicy);
const LazyTermsOfService = withSuspense(TermsOfService);
const LazyRefundPolicy = withSuspense(RefundPolicy);
const LazyVerifyUs = withSuspense(VerifyUs);
const LazyGuidesIndex = withSuspense(GuidesIndex);
const LazyGuidePage = withSuspense(GuidePage);
const LazyAboutPage = withSuspense(AboutPage);
const LazyContactPage = withSuspense(ContactPage);
const LazyFAQPage = withSuspense(FAQPage);
// Fix for React error #426 — these were used as raw `lazy()` exports without
// a Suspense boundary, causing the dashboard's "Just a small detour" page to
// fire whenever an authenticated user clicked through to them.
const LazyMyOverview  = withSuspense(MyOverview);
const LazyMyPayments  = withSuspense(MyPayments);
const LazyMyDocuments = withSuspense(MyDocuments);
const LazyMyCareer    = withSuspense(MyCareer);
const LazyAccountVerify = withSuspense(AccountVerify);
const LazyAccountPaymentStatus = withSuspense(AccountPaymentStatus);
const LazyKenyaCareers    = withSuspense(KenyaCareers);
const LazyKenyaCareersJob = withSuspense(KenyaCareersJob);
const LazyKenyaCareersMyApplications = withSuspense(KenyaCareersMyApplications);
const LazyKenyaCareersAdmin = withSuspense(KenyaCareersAdmin);
const LazyAdminBroadcast = withSuspense(AdminBroadcast);
const LazyAdminNEASync = withSuspense(AdminNEASync);
const LazyIeltsInterestAdmin = withSuspense(IeltsInterestAdmin);
const LazyKenyaCareersCompany = withSuspense(KenyaCareersCompany);
const LazyKenyaCareersEmployers = withSuspense(KenyaCareersEmployers);
const LazyKaziKaribu        = withSuspense(KaziKaribu);
const LazyKaziKaribuBrowse  = withSuspense(KaziKaribuBrowse);
const LazyKaziKaribuJob     = withSuspense(KaziKaribuJob);
const LazyKaziKaribuPost    = withSuspense(KaziKaribuPost);
const LazyKaziKaribuMyPosts = withSuspense(KaziKaribuMyPosts);
const LazyKaziKaribuMyInterests = withSuspense(KaziKaribuMyInterests);
const LazyEmployerDashboard = withSuspense(EmployerDashboard);
const LazyEmployerManage = withSuspense(EmployerManage);
const LazyEmployerRegisterCompany = withSuspense(EmployerRegisterCompany);
const LazyEmployerRegisterSchool = withSuspense(EmployerRegisterSchool);
const LazySchoolsHireTeachers = withSuspense(SchoolsHireTeachers);
// 2026-07 (audit FIND-3): ServiceOrderFlow wraps the paying user's entire
// journey (upload → payment → generating → download). If ANY child throws
// (share modal, delivery banner, photo card, verdict card), the whole page
// whitescreens and the user thinks their money vanished. Wrap it in an
// ErrorBoundary so a warm error card renders instead of a blank screen.
const LazyServiceOrderFlowInner = withSuspense(ServiceOrderFlow);
const LazyServiceOrderFlow = () => (
  <ErrorBoundary>
    <LazyServiceOrderFlowInner />
  </ErrorBoundary>
);
const LazyReferrals = withSuspense(Referrals);
const LazyReferralTerms = withSuspense(ReferralTerms);
const LazyCareerMatch = withSuspense(CareerMatch);
const LazyReportAbuse = withSuspense(ReportAbuse);
const LazyLegalDisclaimer = withSuspense(LegalDisclaimer);
const LazyDataSafety = withSuspense(DataSafety);
const LazyVerify = withSuspense(Verify);
const LazyAgencyMap = withSuspense(AgencyMap);
const LazyComplianceIndex = withSuspense(ComplianceIndex);
const LazyCertificateVerify = withSuspense(CertificateVerify);
const LazyScamLookup = withSuspense(ScamLookup);
const LazyReportFraud = withSuspense(ReportFraud);
const LazyReportScam = withSuspense(ReportScam);
const LazyScamWall = withSuspense(ScamWall);
const LazyScamWallReport = withSuspense(ScamWallReport);
const LazyEmployersDirectory = withSuspense(EmployersDirectory);
const LazyEmployerProfile = withSuspense(EmployerProfile);
const LazyMyVerifiedProfile = withSuspense(MyVerifiedProfile);
const LazyVerifiedProfilePublic = withSuspense(VerifiedProfilePublic);
const LazyDirectHireJobsIndex = withSuspense(DirectHireJobsIndex);
const LazyDirectHireJobDetail = withSuspense(DirectHireJobDetail);
const LazyDirectHireMyApplications = withSuspense(DirectHireMyApplications);
const LazyDirectHireEmployerRegister = withSuspense(DirectHireEmployerRegister);
const LazyDirectHireEmployerDashboard = withSuspense(DirectHireEmployerDashboard);
const LazyDirectHireEmployerListing = withSuspense(DirectHireEmployerListing);
const LazyDirectHireAdmin = withSuspense(DirectHireAdmin);
const LazyGreenCard = withSuspense(GreenCard);
const LazyVisaGuides = withSuspense(VisaGuides);
const LazyVisitVisas = withSuspense(VisitVisas);
const LazyVisitVisaDetail = withSuspense(VisitVisaDetail);
const LazyVisitVisaRequest = withSuspense(VisitVisaRequest);
const LazyVisitVisaCheck = withSuspense(VisitVisaCheck);
const LazyVisitVisaTerms = withSuspense(VisitVisaTerms);
const LazyVisitVisaCases = withSuspense(VisitVisaCases);
const LazyAdminVisitVisas = withSuspense(AdminVisitVisas);
const LazyBlogIndex  = withSuspense(BlogIndex);

// 2026-08 (Tony's spec: Global Work Visa Hub). Self-contained module —
// see server/routes/hub.ts + server/lib/hub-plan-generator.ts. Public
// pages, no auth required for /hub and /hub/countries/:slug; the Tracker
// bounces to sign-in via the same auth_redirect pattern the rest of the
// app uses.
const HubHomepage = lazyWithRetry(() => import("@/pages/hub/index"));
const HubCountry  = lazyWithRetry(() => import("@/pages/hub/country"));
const HubTracker  = lazyWithRetry(() => import("@/pages/hub/tracker"));
const LazyHubHomepage = withSuspense(HubHomepage);
const LazyHubCountry  = withSuspense(HubCountry);
const LazyHubTracker  = withSuspense(HubTracker);
const LazyBlogPost   = withSuspense(BlogPost);
const LazyTrustPage  = withSuspense(TrustPage);
const LazyAutoApplyPage = withSuspense(AutoApplyPage);
const LazyVisaCountry = withSuspense(VisaCountry);
const LazyVisaAssistant = withSuspense(VisaAssistant);
const LazyUploadCV = withSuspense(UploadCV);
const LazyAutoApply = withSuspense(AutoApply);
const LazyForum = withSuspense(Forum);
const LazyLoginPage = withSuspense(LoginPage);
const LazySignupPage = withSuspense(SignupPage);

/** Renders nothing on focused flows (sign-up) where floating widgets get in the way. */
function HideOnFocusedFlows({ children }: { children: import("react").ReactNode }) {
  const [loc] = useLocation();
  // 2026-11: payment/unlock modals announce themselves so floating widgets
  // (chat bubble, activity toast, install prompt) never cover their buttons.
  const [modalOpen, setModalOpen] = useState(false);
  useEffect(() => {
    const h = (e: Event) => setModalOpen(!!(e as CustomEvent).detail?.open);
    window.addEventListener("wah:focus-flow", h);
    return () => window.removeEventListener("wah:focus-flow", h);
  }, []);
  if (modalOpen) return null;
  if (loc === "/signup" || loc.startsWith("/signup/")) return null;
  return <>{children}</>;
}
const LazyForgotPassword = withSuspense(ForgotPassword);
const LazyResetPassword = withSuspense(ResetPassword);
const LazySharedDocument = withSuspense(SharedDocument);
const LazyNotFound = withSuspense(NotFound);
const LazyAdminDashboard = withSuspense(AdminDashboard);
const LazyAdminMainIndex = withSuspense(AdminMainIndex);
const LazyAdminCountries = withSuspense(AdminCountries);
const LazyAdminUsers = withSuspense(AdminUsers);
const LazyAdminPayments = withSuspense(AdminPayments);
const LazyAdminManualUpgrade = withSuspense(AdminManualUpgrade);
const LazyAdminEmailHealth = withSuspense(AdminEmailHealth);
const LazyAdminMpesaHealth = withSuspense(AdminMpesaHealth);
const LazyAdminPlanRecovery = withSuspense(AdminPlanRecovery);
const LazyAdminFinance = withSuspense(AdminFinance);
const LazyAdminVerifyX = withSuspense(AdminVerifyX);
const LazyAdminIntelligence = withSuspense(AdminIntelligence);
const LazyAdminNameGuard = withSuspense(AdminNameGuard);
const LazyAdminKaziKaribu = withSuspense(AdminKaziKaribu);
const LazyAdminLocalJobs = withSuspense(AdminLocalJobs);
const LazyAdminPlatformStats = withSuspense(AdminPlatformStats);
const LazyAdminCvFunnel = withSuspense(AdminCvFunnel);
const LazyAdminVisitorAnalytics = withSuspense(AdminVisitorAnalytics);
const LazyAdminNanjilaVoice = withSuspense(AdminNanjilaVoice);
const LazyJourneyPage = withSuspense(JourneyPage);
const LazySalaryPage = withSuspense(SalaryPage);
const LazyInterviewPage = withSuspense(InterviewPage);
const LazyBookmarksPage = withSuspense(BookmarksPage);
const LazyCalculatorPage = withSuspense(CalculatorPage);
const LazyCanadaPage = withSuspense(CanadaPage);
const LazyCanadaCrsPage = withSuspense(CanadaCrsPage);
const LazyCanadaJobsPage = withSuspense(CanadaJobsPage);
const LazyAdminUnmatchedPayments = withSuspense(AdminUnmatchedPayments);
const LazyAdminServices = withSuspense(AdminServices);
const LazyAdminAlerts = withSuspense(AdminAlerts);
const LazyAdminAgencies = withSuspense(AdminAgencies);
const LazyAdminAgencyClaims = withSuspense(AdminAgencyClaims);
const LazyAdminLicenseExpiry = withSuspense(AdminLicenseExpiry);
const LazyAdminLicenseReminders = withSuspense(AdminLicenseReminders);
const LazyAdminExpiryHeatmap = withSuspense(AdminExpiryHeatmap);
const LazyAdminAgencyAddOns = withSuspense(AdminAgencyAddOns);
const LazyAdminServiceOrders = withSuspense(AdminServiceOrders);
// 2026-06: AdminRevenue + AdminRevenueLive + Landing + NanjilaChatWidget were
// eagerly imported before c8d30ff — they pushed ~250 KB into the main bundle.
// Made lazy with Suspense wrappers to match the pattern used by every other
// admin route. Without these wrappers, the components below render raw lazy()
// without a Suspense boundary, which throws and trips the "Just a small detour"
// error boundary on /admin/revenue, /admin/revenue-live, AND the homepage /.
const LazyAdminRevenue = withSuspense(AdminRevenue);
const LazyAdminRevenueLive = withSuspense(AdminRevenueLive);
const LazyLanding = withSuspense(Landing);
const LazyNanjilaChatWidget = withSuspense(NanjilaChatWidget);
const LazyAdminJobApplications = withSuspense(AdminJobApplications);
const LazyAdminReviewDashboard = withSuspense(AdminReviewDashboard);
const LazyAdminTrustDashboard = withSuspense(AdminTrustDashboard);
const LazyAdminPushNotifications = withSuspense(AdminPushNotifications);
const LazyAdminSmsWhatsApp = withSuspense(AdminSmsWhatsApp);
const LazyAdminAnalytics = withSuspense(AdminAnalytics);
const LazyAdminLogin = withSuspense(AdminLogin);
const LazyAdminReferrals = withSuspense(AdminReferrals);
const LazyAdminConsultations = withSuspense(AdminConsultations);
const LazyAdminGovernmentIntegrations = withSuspense(AdminGovernmentIntegrations);
const LazyAdminPricing = withSuspense(AdminPricing);
const LazyAdminAgencyScores = withSuspense(AdminAgencyScores);
const LazyAdminFraudDetection = withSuspense(AdminFraudDetection);
const LazyAdminScamReports = withSuspense(AdminScamReports);
const LazyAdminComplianceMonitor = withSuspense(AdminComplianceMonitor);
const LazyAdminSecurity = withSuspense(AdminSecurity);
const LazyAdminRefunds = withSuspense(AdminRefunds);
const LazyAdminPlans = withSuspense(AdminPlans);
const LazyAdminLogs = withSuspense(AdminLogs);
const LazyAdminFunnel = withSuspense(AdminFunnel);
const LazyAdminSuccessStories = withSuspense(AdminSuccessStories);
const LazyAdminReportedAgencies = withSuspense(AdminReportedAgencies);
const LazyAdminBookings = withSuspense(AdminBookings);
const LazyAdminAgencyRatings = withSuspense(AdminAgencyRatings);
const LazyAdminPortalHealth = withSuspense(AdminPortalHealth);
const LazyAdminModeration = withSuspense(AdminModeration);
// 2026-06: was previously mounted as raw `AdminSupabaseStats` (no Suspense
// boundary), which threw React error #426 the moment an authenticated user
// navigated to /admin/supabase-stats — surfaced as the "Just a small detour"
// error page. Wrapping with withSuspense fixes it. Same fix applied to
// AdminErrorMonitor and PayPage (the two other raw-lazy components left
// in the route list).
const LazyAdminSupabaseStats = withSuspense(AdminSupabaseStats);
const LazyAdminErrorMonitor = withSuspense(AdminErrorMonitor);
const LazyPayPage           = withSuspense(PayPage);
const LazyCommunityPortals = withSuspense(CommunityPortals);
const LazyToolsHub = withSuspense(ToolsHub);
const LazyATSCVChecker = withSuspense(ATSCVChecker);
const LazyCvAiBuilder = withSuspense(CvAiBuilder);
const LazyJobScamChecker = withSuspense(JobScamChecker);
const LazyCVTemplates = withSuspense(CVTemplates);
const LazyJobApplicationAssistant = withSuspense(JobApplicationAssistant);
const LazyToolReport = withSuspense(ToolReport);
const LazyBulkAgencyVerify = withSuspense(BulkAgencyVerify);
const LazyVisaCheck = withSuspense(VisaCheck);
const LazyOfferCheck = withSuspense(OfferCheck);
const LazyIeltsVerify = withSuspense(IeltsVerify);
const LazyWriteFromScratch = withSuspense(WriteFromScratch);
const LazyGlobalOpportunities = withSuspense(GlobalOpportunities);

// =============================================================================
// Routes
// =============================================================================

function AuthenticatedRoutes() {
  return (
    <Switch>
      <Route path="/" component={LazyDashboard} />
      <Route path="/dashboard" component={LazyDashboard} />
      <Route path="/pricing" component={LazyPricing} />
      <Route path="/payment" component={LazyPayment} />
      <Route path="/pay" component={LazyPayPage} />
      <Route path="/country/:code" component={LazyCountry} />
      <Route path="/forum/:country" component={LazyForum} />
      <Route path="/services" component={LazyServices} />
      <Route path="/service-order/:serviceId" component={LazyServiceOrderPage} />
      <Route path="/my-orders" component={LazyMyOrders} />
      <Route path="/order/:orderId" component={LazyOrderDetail} />
      <Route path="/nea-agencies" component={LazyNeaAgencies} />
      <Route path="/agencies" component={LazyAgenciesMarketplace} />
      <Route path="/agencies/:agencyId" component={LazyAgencyProfilePage} />
      <Route path="/employers" component={LazyEmployersDirectory} />
      <Route path="/employers/:employerId" component={LazyEmployerProfile} />
      {/* Verified Migration Profile — Phase 2 of the "Direct Hire Exchange" */}
      <Route path="/my-profile" component={LazyMyVerifiedProfile} />
      <Route path="/verified/:token" component={LazyVerifiedProfilePublic} />
      {/* Direct Hire Exchange — Phase 3: Success-Fee Marketplace (fee collection NOT implemented) */}
      {/* Order matters: specific paths before the employer :id-bearing routes */}
      <Route path="/direct-hire/employer/register" component={LazyDirectHireEmployerRegister} />
      <Route path="/direct-hire/employer/dashboard" component={LazyDirectHireEmployerDashboard} />
      <Route path="/direct-hire/employer/listings/:id" component={LazyDirectHireEmployerListing} />
      <Route path="/direct-hire/my-applications" component={LazyDirectHireMyApplications} />
      <Route path="/direct-hire/jobs/:id" component={LazyDirectHireJobDetail} />
      <Route path="/direct-hire/jobs" component={LazyDirectHireJobsIndex} />
      <Route path="/admin/direct-hire" component={LazyDirectHireAdmin} />
      {/* Scout Jobs — order matters: /post must be before /:id */}
      <Route path="/scout-jobs/post" component={LazyScoutJobPost} />
      <Route path="/scout-jobs/:id" component={LazyScoutJobDetail} />
      <Route path="/scout-jobs" component={LazyScoutJobsIndex} />
      <Route path="/share/:token" component={LazySharePage} />
      {/* Fraud Intelligence Directory — order matters: index before /:slug */}
      <Route path="/agencies-reported" component={LazyAgenciesReportedIndex} />
      <Route path="/agencies-reported/:slug" component={LazyAgencyReported} />
      {/* LinkedIn AI Optimizer — Pro tool, workspace at /tools/linkedin-optimize */}
      <Route path="/tools/linkedin-optimize" component={LazyLinkedinOptimize} />
      <Route path="/student-visas" component={LazyStudentVisas} />
      <Route path="/passport-application" component={LazyPassportApplication} />
      <Route path="/good-conduct" component={LazyGoodConduct} />
      <Route path="/tax-compliance-certificate" component={LazyTaxComplianceCertificate} />
      <Route path="/helb-clearance" component={LazyHelbClearance} />
      <Route path="/birth-certificate" component={LazyBirthCertificate} />
      <Route path="/community" component={LazyCommunity} />
      <Route path="/assisted-apply/purchase/:packId" component={LazyAssistedApply} />
      <Route path="/assisted-apply/new" component={LazyAssistedApply} />
      <Route path="/assisted-apply/application/:applicationId" component={LazyAssistedApply} />
      <Route path="/assisted-apply" component={LazyAssistedApply} />
      <Route path="/application-tracker" component={LazyApplicationTracker} />
      <Route path="/ielts-prep/reading/:testId" component={LazyIeltsReadingTest} />
      <Route path="/ielts-prep/writing" component={LazyIeltsWriting} />
      <Route path="/ielts-prep" component={LazyIeltsPrepHub} />
      <Route path="/profile" component={LazyProfile} />
      <Route path="/my-account" component={() => <Suspense fallback={<div />}><MyAccountPage /></Suspense>} />
      <Route path="/my-payments" component={LazyMyPayments} />
      <Route path="/payments" component={LazyMyPayments} />
      <Route path="/my-documents" component={LazyMyDocuments} />
      <Route path="/my-overview" component={LazyMyOverview} />
      <Route path="/my-career" component={LazyMyCareer} />
      <Route path="/account/verify" component={LazyAccountVerify} />
      <Route path="/account/payment-status" component={LazyAccountPaymentStatus} />
      {/* Kazi Karibu — individual employer postings (docs/kazi-karibu/STRATEGY.md) */}
      <Route path="/kazi-karibu" component={LazyKaziKaribu} />
      <Route path="/kazi-karibu/browse" component={LazyKaziKaribuBrowse} />
      <Route path="/kazi-karibu/job/:id" component={LazyKaziKaribuJob} />
      <Route path="/kazi-karibu/post" component={LazyKaziKaribuPost} />
      <Route path="/kazi-karibu/my-posts" component={LazyKaziKaribuMyPosts} />
      <Route path="/kazi-karibu/my-interests" component={LazyKaziKaribuMyInterests} />

      {/* Kenya Careers — Phase 1 public browse + Phase 2 applications */}
      <Route path="/kenya-careers/schools" component={LazySchoolsHireTeachers} />
      {/* 2026-10: /employers is taken by the overseas EmployersDirectory (registered first), so the Kenya employer landing page never rendered. Give it its own path. */}
      <Route path="/kenya-careers/employers" component={LazyKenyaCareersEmployers} />
      <Route path="/schools" component={LazySchoolsHireTeachers} />
      <Route path="/kenya-careers" component={LazyKenyaCareers} />
      <Route path="/kenya-careers/job/:id" component={LazyKenyaCareersJob} />
      <Route path="/kenya-careers/my-applications" component={LazyKenyaCareersMyApplications} />
      <Route path="/admin/kenya-careers" component={LazyKenyaCareersAdmin} />
      <Route path="/admin/broadcast" component={LazyAdminBroadcast} />
      <Route path="/admin/nea-sync" component={LazyAdminNEASync} />
      <Route path="/autoapply" component={LazyAutoApplyPage} />
      <Route path="/admin/ielts-interest" component={LazyIeltsInterestAdmin} />
      <Route path="/kenya-careers/company/:slug" component={LazyKenyaCareersCompany} />
      <Route path="/employers" component={LazyKenyaCareersEmployers} />
      {/* Phase 4: employer self-service portal */}
      <Route path="/employer/dashboard" component={LazyEmployerDashboard} />
      <Route path="/employer/register-company" component={LazyEmployerRegisterCompany} />
      <Route path="/employer/register-school" component={LazyEmployerRegisterSchool} />
      <Route path="/employer/companies/:id/manage" component={LazyEmployerManage} />
      <Route path="/services/order/:slug" component={LazyServiceOrderFlow} />
      {/* 2026-08 (guest orders): public magic-link download page — no auth. */}
      <Route path="/download/:token" component={withSuspense(DownloadMagic)} />
      <Route path="/login" component={LazyLoginPage} />
      <Route path="/signup" component={LazySignupPage} />
      <Route path="/forgot-password" component={LazyForgotPassword} />
      <Route path="/reset-password" component={LazyResetPassword} />
      <Route path="/shared/:id" component={LazySharedDocument} />
      <Route path="/admin" component={LazyAdminDashboard} />
      <Route path="/admin/home" component={LazyAdminMainIndex} />
      <Route path="/admin/login" component={LazyAdminLogin} />
      <Route path="/admin/countries" component={LazyAdminCountries} />
      <Route path="/admin/users" component={LazyAdminUsers} />
      <Route path="/admin/payments" component={LazyAdminPayments} />
      <Route path="/admin/manual-upgrade" component={LazyAdminManualUpgrade} />
      <Route path="/admin/email-health" component={LazyAdminEmailHealth} />
      <Route path="/admin/mpesa-health" component={LazyAdminMpesaHealth} />
      <Route path="/admin/plan-recovery" component={LazyAdminPlanRecovery} />
      <Route path="/admin/finance" component={LazyAdminFinance} />
      <Route path="/admin/verifyx" component={LazyAdminVerifyX} />
      <Route path="/admin/intelligence" component={LazyAdminIntelligence} />
      <Route path="/admin/name-guard" component={LazyAdminNameGuard} />
      <Route path="/admin/kazi-karibu" component={LazyAdminKaziKaribu} />
      <Route path="/admin/local-jobs" component={LazyAdminLocalJobs} />
      <Route path="/admin/platform-stats" component={LazyAdminPlatformStats} />
      <Route path="/admin/cv-funnel" component={LazyAdminCvFunnel} />
      <Route path="/admin/visitor-analytics" component={LazyAdminVisitorAnalytics} />
      <Route path="/admin/nanjila-voice" component={LazyAdminNanjilaVoice} />
      <Route path="/journey/:country" component={LazyJourneyPage} />
      <Route path="/journey" component={LazyJourneyPage} />
      <Route path="/salary" component={LazySalaryPage} />
      <Route path="/interview/:sessionId" component={LazyInterviewPage} />
      <Route path="/interview" component={LazyInterviewPage} />
      <Route path="/bookmarks" component={LazyBookmarksPage} />
      <Route path="/apply/:jobId">{() => <RedirectToDestinations />}</Route>
      <Route path="/calculator" component={LazyCalculatorPage} />
      {/* 2026-06 Canada Express Entry hub */}
      <Route path="/canada/crs" component={LazyCanadaCrsPage} />
      <Route path="/canada/jobs" component={LazyCanadaJobsPage} />
      <Route path="/canada" component={LazyCanadaPage} />
      <Route path="/admin/unmatched-payments" component={LazyAdminUnmatchedPayments} />
      <Route path="/admin/services" component={LazyAdminServices} />
      <Route path="/admin/alerts" component={LazyAdminAlerts} />
      <Route path="/admin/agencies" component={LazyAdminAgencies} />
      <Route path="/admin/agency-claims" component={LazyAdminAgencyClaims} />
      <Route path="/admin/license-expiry" component={LazyAdminLicenseExpiry} />
      <Route path="/admin/license-reminders" component={LazyAdminLicenseReminders} />
      <Route path="/admin/expiry-heatmap" component={LazyAdminExpiryHeatmap} />
      <Route path="/admin/agency-addons" component={LazyAdminAgencyAddOns} />
      <Route path="/admin/service-orders" component={LazyAdminServiceOrders} />
      <Route path="/admin/job-applications" component={LazyAdminJobApplications} />
      <Route path="/admin/review-dashboard" component={LazyAdminReviewDashboard} />
      <Route path="/admin/trust-dashboard" component={LazyAdminTrustDashboard} />
      <Route path="/admin/push-notifications" component={LazyAdminPushNotifications} />
      <Route path="/admin/sms-whatsapp" component={LazyAdminSmsWhatsApp} />
      <Route path="/admin/analytics" component={LazyAdminAnalytics} />
      <Route path="/admin/referrals" component={LazyAdminReferrals} />
      <Route path="/admin/consultations" component={LazyAdminConsultations} />
      <Route path="/admin/government-integrations" component={LazyAdminGovernmentIntegrations} />
      <Route path="/admin/pricing" component={LazyAdminPricing} />
      <Route path="/admin/agency-scores" component={LazyAdminAgencyScores} />
      <Route path="/admin/fraud-detection" component={LazyAdminFraudDetection} />
      <Route path="/admin/scam-reports" component={LazyAdminScamReports} />
      <Route path="/admin/visit-visas" component={LazyAdminVisitVisas} />
      <Route path="/admin/compliance-monitor" component={LazyAdminComplianceMonitor} />
      <Route path="/admin/security" component={LazyAdminSecurity} />
      <Route path="/admin/refunds" component={LazyAdminRefunds} />
      <Route path="/admin/revenue" component={LazyAdminRevenue} />
      <Route path="/admin/revenue-live" component={LazyAdminRevenueLive} />
      <Route path="/admin/plans" component={LazyAdminPlans} />
      <Route path="/admin/logs" component={LazyAdminLogs} />
      <Route path="/admin/error-monitor" component={LazyAdminErrorMonitor} />
      <Route path="/admin/funnel" component={LazyAdminFunnel} />
      <Route path="/admin/success-stories" component={LazyAdminSuccessStories} />
      <Route path="/admin/reported-agencies" component={LazyAdminReportedAgencies} />
      <Route path="/admin/bookings" component={LazyAdminBookings} />
      <Route path="/admin/agency-ratings" component={LazyAdminAgencyRatings} />
      <Route path="/admin/portal-health" component={LazyAdminPortalHealth} />
      <Route path="/admin/moderation" component={LazyAdminModeration} />
      <Route path="/admin/supabase-stats" component={LazyAdminSupabaseStats} />
      <Route path="/portals/community" component={LazyCommunityPortals} />
      <Route path="/referrals" component={LazyReferrals} />
      <Route path="/referral-terms" component={LazyReferralTerms} />
      <Route path="/career-match" component={LazyCareerMatch} />
      <Route path="/agency-portal" component={LazyAgencyPortal} />
      <Route path="/privacy-policy" component={LazyPrivacyPolicy} />
      <Route path="/terms-of-service" component={LazyTermsOfService} />
      <Route path="/terms">{() => <RedirectTo to="/terms-of-service" />}</Route>
      <Route path="/jobs">{() => <RedirectTo to="/direct-hire/jobs" />}</Route>
      <Route path="/refund-policy" component={LazyRefundPolicy} />
      <Route path="/verify-us" component={LazyVerifyUs} />
      <Route path="/guides/:slug" component={LazyGuidePage} />
      <Route path="/guides" component={LazyGuidesIndex} />
      <Route path="/about" component={LazyAboutPage} />
      <Route path="/contact" component={LazyContactPage} />
      <Route path="/faq" component={LazyFAQPage} />
      <Route path="/report-abuse" component={LazyReportAbuse} />
      <Route path="/verify" component={LazyVerify} />
      <Route path="/agency-map" component={LazyAgencyMap} />
      <Route path="/compliance-index" component={LazyComplianceIndex} />
      <Route path="/certificate/:certificateId" component={LazyCertificateVerify} />
      <Route path="/scam-lookup" component={LazyScamLookup} />
      <Route path="/report-fraud" component={LazyReportFraud} />
      <Route path="/report-scam" component={LazyReportScam} />
      <Route path="/scam-wall/:id" component={LazyScamWallReport} />
      <Route path="/scam-wall" component={LazyScamWall} />
      <Route path="/legal-disclaimer" component={LazyLegalDisclaimer} />
      <Route path="/data-safety" component={LazyDataSafety} />
      <Route path="/green-card" component={LazyGreenCard} />
      <Route path="/visa-guides" component={LazyVisaGuides} />
      <Route path="/visit-visas/request" component={LazyVisitVisaRequest} />
      <Route path="/visit-visas/check" component={LazyVisitVisaCheck} />
      <Route path="/visit-visas/terms" component={LazyVisitVisaTerms} />
      <Route path="/visit-visas/my-cases/:id" component={LazyVisitVisaCases} />
      <Route path="/visit-visas/my-cases" component={LazyVisitVisaCases} />
      <Route path="/visit-visas/:slug" component={LazyVisitVisaDetail} />
      <Route path="/visit-visas" component={LazyVisitVisas} />
      {/* 2026-08: Global Work Visa Hub — top-of-funnel, public. */}
      <Route path="/hub" component={LazyHubHomepage} />
      <Route path="/hub/countries/:slug" component={LazyHubCountry} />
      <Route path="/hub/tracker" component={LazyHubTracker} />
      <Route path="/blog" component={LazyBlogIndex} />
      <Route path="/blog/:slug" component={LazyBlogPost} />
      <Route path="/trust" component={LazyTrustPage} />
      <Route path="/visa/:country" component={LazyVisaCountry} />
      <Route path="/visa-assistant" component={LazyVisaAssistant} />
      <Route path="/bulk-apply">{() => <RedirectToDestinations />}</Route>
      <Route path="/upload-cv" component={LazyUploadCV} />
      <Route path="/tools/auto-apply" component={LazyAutoApply} />
      <Route path="/tools/interview-practice" component={LazyWInterviewPractice} />
      <Route path="/tools/job-match">{() => <RedirectToDestinations />}</Route>
      <Route path="/tools" component={LazyToolsHub} />
      <Route path="/tools/ats-cv-checker" component={LazyATSCVChecker} />
      <Route path="/tools/cv-ai-builder" component={LazyCvAiBuilder} />
      <Route path="/tools/job-scam-checker" component={LazyJobScamChecker} />
      <Route path="/tools/visa-sponsorship-jobs">{() => <RedirectToDestinations />}</Route>
      <Route path="/tools/bulk-agency-verify" component={LazyBulkAgencyVerify} />
      <Route path="/tools/visa-check" component={LazyVisaCheck} />
      <Route path="/tools/offer-check" component={LazyOfferCheck} />
      <Route path="/tools/ielts-verify" component={LazyIeltsVerify} />
      <Route path="/tools/write-from-scratch" component={LazyWriteFromScratch} />
      <Route path="/global-opportunities" component={LazyGlobalOpportunities} />
      <Route path="/tools/cv-templates" component={LazyCVTemplates} />
      <Route path="/tools/job-application-assistant" component={LazyJobApplicationAssistant} />
      <Route path="/report/:toolName/:reportId" component={LazyToolReport} />
      <Route component={LazyNotFound} />
    </Switch>
  );
}

function Router() {
  const { user, isLoading } = useAuth();
  const [, navigate] = useLocation();
  const [loadingTimedOut, setLoadingTimedOut] = useState(false);

  // Safety net: if auth check takes > 12 seconds, unblock the app.
  // We previously used 4 s, which fired during cold Render starts (where
  // the first /api/auth/user can take 3-6 s), silently dumping the user
  // into the unauthenticated Switch and bouncing them. 12 s is long
  // enough to absorb cold starts while still preventing an infinite
  // spinner if /api/auth/user is genuinely broken.
  useEffect(() => {
    if (!isLoading) return;
    const timer = setTimeout(() => setLoadingTimedOut(true), 12000);
    return () => clearTimeout(timer);
  }, [isLoading]);

  // Reset timeout flag when loading resolves normally
  useEffect(() => {
    if (!isLoading) setLoadingTimedOut(false);
  }, [isLoading]);

  // Prefetch critical data only when authenticated
  useEffect(() => {
    if (user) {
      prefetchCriticalData();
    }
  }, [user]);

  // Keep session alive and refresh active-user tracker every 60 s
  useHeartbeat();
  useBehaviorTracker();
  // useNanjilaIdleNudge now lives in the Nanjila widget (runs for every visitor).

  // Poll for service price changes every 10 s — reload if prices changed
  useEffect(() => {
    const stop = startServicesPriceWatcher();
    return stop;
  }, []);

  // After Replit OIDC login, honour the stored redirect path.
  // 2026-08 (Tony's "app keeps jumping" fix): guard against firing more than
  // once per session. The old version fired on EVERY user change — including
  // the moment the email/password login modal populated the auth cache —
  // which raced the modal's own navigate() and made the app visibly bounce
  // between pages. Use a ref so we only honour the redirect on the initial
  // "already-authenticated on page load" path (Replit OIDC returns via full
  // page navigation, so this effect running once at mount is the right hook).
  const oidcRedirectHandled = useRef(false);
  useEffect(() => {
    if (user && !oidcRedirectHandled.current) {
      oidcRedirectHandled.current = true;
      const redirect = localStorage.getItem("auth_redirect");
      if (redirect && redirect !== "/" && redirect !== "/dashboard") {
        localStorage.removeItem("auth_redirect");
        navigate(redirect, { replace: true });
      }
    }
  }, [user]);

  // Capture ?ref= referral code on first visit — persists through signup flow
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get("ref");
    if (ref) {
      localStorage.setItem("referral_code", ref);
    }
    // 2026-07 (viral share loop): also feed the same value into the share-loop
    // tracker so it survives the auth flow and gets attached to the eventual
    // paid order. Different storage key (wah_ref_v1) with a 30-day TTL, kept
    // separate from the existing referral_code system so both continue to work.
    import("@/lib/referral").then((m) => m.captureRefFromUrl()).catch(() => {});
  }, []);

  // 2026-11 (Tony): NO automatic upgrade popups. The old page-view funnel
  // opened the upgrade modal ~1s after login (login = 2 page views). Payment
  // prompts now appear only when a user taps a locked/premium action.

  if (isLoading && !loadingTimedOut) {
    return <LoadingScreen />;
  }

  if (!user) {
    return (
      <Switch>
        <Route path="/" component={LazyLanding} />
        <Route path="/privacy-policy" component={LazyPrivacyPolicy} />
        <Route path="/terms-of-service" component={LazyTermsOfService} />
        <Route path="/terms">{() => <RedirectTo to="/terms-of-service" />}</Route>
        <Route path="/jobs">{() => <RedirectTo to="/direct-hire/jobs" />}</Route>
        <Route path="/refund-policy" component={LazyRefundPolicy} />
        <Route path="/about" component={LazyAboutPage} />
        <Route path="/contact" component={LazyContactPage} />
        <Route path="/faq" component={LazyFAQPage} />
        <Route path="/nea-agencies" component={LazyNeaAgencies} />
        <Route path="/agencies" component={LazyAgenciesMarketplace} />
        <Route path="/agencies/:agencyId" component={LazyAgencyProfilePage} />
        <Route path="/employers" component={LazyEmployersDirectory} />
        <Route path="/employers/:employerId" component={LazyEmployerProfile} />
        {/* Verified Migration Profile — public share page works signed-out too */}
        <Route path="/verified/:token" component={LazyVerifiedProfilePublic} />
        {/* Direct Hire Exchange — Phase 3: browsing/viewing listings is public; applying needs auth (handled in-page) */}
        <Route path="/direct-hire/jobs/:id" component={LazyDirectHireJobDetail} />
        <Route path="/direct-hire/jobs" component={LazyDirectHireJobsIndex} />
        {/* Scout Jobs — public list + detail. /post gate is server-side (auth required). */}
        <Route path="/scout-jobs/post" component={LazyScoutJobPost} />
        <Route path="/scout-jobs/:id" component={LazyScoutJobDetail} />
        <Route path="/scout-jobs" component={LazyScoutJobsIndex} />
        <Route path="/share/:token" component={LazySharePage} />
      {/* Fraud Intelligence Directory — public, no auth required. Index before /:slug */}
      <Route path="/agencies-reported" component={LazyAgenciesReportedIndex} />
      <Route path="/agencies-reported/:slug" component={LazyAgencyReported} />
        {/* LinkedIn Optimizer — page shows a friendly sign-in prompt for guests. */}
        <Route path="/tools/linkedin-optimize" component={LazyLinkedinOptimize} />
        <Route path="/student-visas" component={LazyStudentVisas} />
        <Route path="/passport-application" component={LazyPassportApplication} />
      <Route path="/good-conduct" component={LazyGoodConduct} />
      <Route path="/tax-compliance-certificate" component={LazyTaxComplianceCertificate} />
      <Route path="/helb-clearance" component={LazyHelbClearance} />
      <Route path="/birth-certificate" component={LazyBirthCertificate} />
      <Route path="/community" component={LazyCommunity} />
        <Route path="/assisted-apply/purchase/:packId" component={LazyAssistedApply} />
        <Route path="/assisted-apply" component={LazyAssistedApply} />
        {/* 2026-08 (Tony bug report): /apply/:jobId was only in the authed
            block, so logged-out users clicking "Apply now" on a visa-sponsor
            job hit 404. Making it public — the prep page renders fine
            without auth, and the Continue button still hits the paywall gate
            if the redirect endpoint requires payment. */}
        <Route path="/apply/:jobId">{() => <RedirectToDestinations />}</Route>
        <Route path="/admin/login" component={LazyAdminLogin} />
        <Route path="/admin" component={LazyAdminLogin} />
        <Route path="/referral-terms" component={LazyReferralTerms} />
        <Route path="/agency-portal" component={LazyAgencyPortal} />
        <Route path="/report-abuse" component={LazyReportAbuse} />
        <Route path="/verify" component={LazyVerify} />
        <Route path="/agency-map" component={LazyAgencyMap} />
        <Route path="/compliance-index" component={LazyComplianceIndex} />
        <Route path="/certificate/:certificateId" component={LazyCertificateVerify} />
        <Route path="/scam-lookup" component={LazyScamLookup} />
        <Route path="/report-fraud" component={LazyReportFraud} />
        <Route path="/report-scam" component={LazyReportScam} />
        <Route path="/scam-wall/:id" component={LazyScamWallReport} />
      <Route path="/scam-wall" component={LazyScamWall} />
        <Route path="/legal-disclaimer" component={LazyLegalDisclaimer} />
        <Route path="/data-safety" component={LazyDataSafety} />
        <Route path="/pricing" component={LazyPricing} />
        <Route path="/payment" component={LazyPayment} />
        <Route path="/pay" component={LazyPayPage} />
        <Route path="/tools" component={LazyToolsHub} />
        <Route path="/tools/ats-cv-checker" component={LazyATSCVChecker} />
      <Route path="/tools/cv-ai-builder" component={LazyCvAiBuilder} />
        <Route path="/tools/job-scam-checker" component={LazyJobScamChecker} />
        <Route path="/tools/visa-sponsorship-jobs">{() => <RedirectToDestinations />}</Route>
        <Route path="/tools/bulk-agency-verify" component={LazyBulkAgencyVerify} />
      <Route path="/tools/visa-check" component={LazyVisaCheck} />
      <Route path="/tools/offer-check" component={LazyOfferCheck} />
      <Route path="/tools/ielts-verify" component={LazyIeltsVerify} />
      <Route path="/tools/write-from-scratch" component={LazyWriteFromScratch} />
        <Route path="/tools/cv-templates" component={LazyCVTemplates} />
        <Route path="/tools/job-application-assistant" component={LazyJobApplicationAssistant} />
        <Route path="/report/:toolName/:reportId" component={LazyToolReport} />
        <Route path="/green-card" component={LazyGreenCard} />
        <Route path="/visa-guides" component={LazyVisaGuides} />
        {/* 2026-08 (SEO + trust + public browsing): all these pages MUST be
            reachable without an account. /trust counters "workabroadhub is a
            scam" AI Overview; /visit-visas + /blog target long-tail search;
            /agencies + /nea-agencies + /agencies-reported are the fraud-
            protection surface people find via Google and NEED to reach
            without signing up first; /scam-wall + /report-* are the trust-
            report public utilities; /journey + /salary + /guides are
            informational SEO magnets; /kenya-careers + /forum are open
            community browse. All were only registered in AuthenticatedRoutes
            so anonymous visitors got 404s. */}
        <Route path="/trust" component={LazyTrustPage} />
        <Route path="/visit-visas/request" component={LazyVisitVisaRequest} />
      <Route path="/visit-visas/check" component={LazyVisitVisaCheck} />
      <Route path="/visit-visas/terms" component={LazyVisitVisaTerms} />
      <Route path="/visit-visas/my-cases/:id" component={LazyVisitVisaCases} />
      <Route path="/visit-visas/my-cases" component={LazyVisitVisaCases} />
      <Route path="/visit-visas/:slug" component={LazyVisitVisaDetail} />
      <Route path="/visit-visas" component={LazyVisitVisas} />
        {/* 2026-08: Global Work Visa Hub — also mounted in the auth block
            so signed-in traffic hits the same URLs without a redirect. */}
        <Route path="/hub" component={LazyHubHomepage} />
        <Route path="/hub/countries/:slug" component={LazyHubCountry} />
        <Route path="/hub/tracker" component={LazyHubTracker} />
        <Route path="/blog" component={LazyBlogIndex} />
        <Route path="/blog/:slug" component={LazyBlogPost} />
        <Route path="/agencies" component={LazyAgenciesMarketplace} />
        <Route path="/agencies/:agencyId" component={LazyAgencyProfilePage} />
        <Route path="/nea-agencies" component={LazyNeaAgencies} />
        <Route path="/agencies-reported" component={LazyAgenciesReportedIndex} />
        <Route path="/agencies-reported/:slug" component={LazyAgencyReported} />
        <Route path="/scam-wall/:id" component={LazyScamWallReport} />
      <Route path="/scam-wall" component={LazyScamWall} />
        <Route path="/report-fraud" component={LazyReportFraud} />
        <Route path="/report-scam" component={LazyReportScam} />
        <Route path="/report-abuse" component={LazyReportAbuse} />
        <Route path="/journey/:country" component={LazyJourneyPage} />
        <Route path="/journey" component={LazyJourneyPage} />
        <Route path="/salary" component={LazySalaryPage} />
        <Route path="/guides/:slug" component={LazyGuidePage} />
        <Route path="/guides" component={LazyGuidesIndex} />
        <Route path="/agency-map" component={LazyAgencyMap} />
        <Route path="/compliance-index" component={LazyComplianceIndex} />
        <Route path="/certificate/:certificateId" component={LazyCertificateVerify} />
        <Route path="/verify" component={LazyVerify} />
        <Route path="/verify-us" component={LazyVerifyUs} />
        <Route path="/portals/community" component={LazyCommunityPortals} />
        {/* 2026-11 (error sweep): Kazi Karibu was only routed for signed-in users, so signed-out
            visitors (and shared links) hit "Page not found". Browse pages are public; posting and
            "my" pages send people to sign in and back. */}
        <Route path="/kazi-karibu" component={LazyKaziKaribu} />
        <Route path="/kazi-karibu/browse" component={LazyKaziKaribuBrowse} />
        <Route path="/kazi-karibu/job/:id" component={LazyKaziKaribuJob} />
        <Route path="/kazi-karibu/post">{() => { window.location.replace("/login?redirect=" + encodeURIComponent("/kazi-karibu/post")); return null; }}</Route>
        <Route path="/kazi-karibu/my-posts">{() => { window.location.replace("/login?redirect=" + encodeURIComponent("/kazi-karibu/my-posts")); return null; }}</Route>
        <Route path="/kazi-karibu/my-interests">{() => { window.location.replace("/login?redirect=" + encodeURIComponent("/kazi-karibu/my-interests")); return null; }}</Route>
        {/* Employer + "my applications" pages need an account: sign in, then come straight back. */}
        <Route path="/employer/*">{() => { window.location.replace("/login?redirect=" + encodeURIComponent(window.location.pathname + window.location.search)); return null; }}</Route>
        <Route path="/kenya-careers/my-applications">{() => { window.location.replace("/login?redirect=" + encodeURIComponent("/kenya-careers/my-applications")); return null; }}</Route>
        <Route path="/kenya-careers/schools" component={LazySchoolsHireTeachers} />
        {/* 2026-10: /employers is taken by the overseas EmployersDirectory (registered first), so the Kenya employer landing page never rendered. Give it its own path. */}
        <Route path="/kenya-careers/employers" component={LazyKenyaCareersEmployers} />
        <Route path="/schools" component={LazySchoolsHireTeachers} />
        <Route path="/kenya-careers" component={LazyKenyaCareers} />
        <Route path="/kenya-careers/job/:id" component={LazyKenyaCareersJob} />
        <Route path="/kenya-careers/company/:slug" component={LazyKenyaCareersCompany} />
        <Route path="/employers" component={LazyKenyaCareersEmployers} />
        <Route path="/forum/:country" component={LazyForum} />
        <Route path="/community" component={LazyCommunity} />
        <Route path="/student-visas" component={LazyStudentVisas} />
        <Route path="/passport-application" component={LazyPassportApplication} />
        <Route path="/good-conduct" component={LazyGoodConduct} />
        <Route path="/tax-compliance-certificate" component={LazyTaxComplianceCertificate} />
        <Route path="/helb-clearance" component={LazyHelbClearance} />
        <Route path="/birth-certificate" component={LazyBirthCertificate} />
        <Route path="/calculator" component={LazyCalculatorPage} />
        <Route path="/visa/:country" component={LazyVisaCountry} />
        <Route path="/visa-assistant" component={LazyVisaAssistant} />
        <Route path="/bulk-apply">{() => <RedirectToDestinations />}</Route>
        <Route path="/upload-cv" component={LazyUploadCV} />
        <Route path="/tools/auto-apply" component={LazyAutoApply} />
      <Route path="/tools/interview-practice" component={LazyWInterviewPractice} />
      <Route path="/tools/job-match">{() => <RedirectToDestinations />}</Route>
        <Route path="/services" component={LazyServices} />
        {/* 2026-08 (P0 — Tony's anonymous-checkout directive): these two
            routes MUST be reachable by logged-out users so career-service
            purchases + magic-link downloads work without an account. The
            duplicate up in AuthenticatedRoutes covers signed-in users. */}
        <Route path="/services/order/:slug" component={LazyServiceOrderFlow} />
        <Route path="/download/:token" component={withSuspense(DownloadMagic)} />
        <Route path="/country/:code" component={LazyCountry} />
        <Route path="/forum/:country" component={LazyForum} />
        <Route path="/dashboard" component={ProtectedRedirect} />
        <Route path="/my-documents" component={ProtectedRedirect} />
        <Route path="/my-payments" component={ProtectedRedirect} />
        <Route path="/payments" component={ProtectedRedirect} />
        <Route path="/my-account" component={ProtectedRedirect} />
        <Route path="/my-overview" component={ProtectedRedirect} />
        <Route path="/my-orders" component={ProtectedRedirect} />
        <Route path="/order/:orderId" component={ProtectedRedirect} />
        <Route path="/application-tracker" component={ProtectedRedirect} />
        <Route path="/ielts-prep/reading/:testId" component={ProtectedRedirect} />
        <Route path="/ielts-prep/writing" component={ProtectedRedirect} />
        <Route path="/ielts-prep" component={ProtectedRedirect} />
        <Route path="/profile" component={ProtectedRedirect} />
        <Route path="/my-profile" component={ProtectedRedirect} />
        <Route path="/direct-hire/my-applications" component={ProtectedRedirect} />
        <Route path="/direct-hire/employer/register" component={ProtectedRedirect} />
        <Route path="/direct-hire/employer/dashboard" component={ProtectedRedirect} />
        <Route path="/direct-hire/employer/listings/:id" component={ProtectedRedirect} />
        <Route path="/admin/direct-hire" component={ProtectedRedirect} />
        <Route path="/autoapply" component={ProtectedRedirect} />
        <Route path="/referrals" component={ProtectedRedirect} />
        <Route path="/career-match" component={ProtectedRedirect} />
        <Route path="/service-order/:serviceId" component={LazyServiceOrderPage} />
        <Route path="/global-opportunities" component={LazyGlobalOpportunities} />
        {/* Canada Express Entry hub — Pro feature; logged-out users get
            redirected to sign in so they can subscribe. */}
        <Route path="/canada/crs" component={ProtectedRedirect} />
        <Route path="/canada/jobs" component={ProtectedRedirect} />
        <Route path="/canada" component={ProtectedRedirect} />
        <Route path="/login" component={LazyLoginPage} />
        <Route path="/signup" component={LazySignupPage} />
        <Route path="/forgot-password" component={LazyForgotPassword} />
        <Route path="/reset-password" component={LazyResetPassword} />
        <Route path="/shared/:id" component={LazySharedDocument} />
        <Route path="/error" component={LazyWErrorRoute} />
        <Route path="/admin/:rest*" component={LazyAdminLogin} />
        <Route component={LazyNotFound} />
      </Switch>
    );
  }

  return (
    <>
      {/* 2026-09 (mobile overhaul): BottomNav is `fixed bottom-0` and ~64px
          tall (plus the safe-area inset on notched phones). No individual
          page reserves space for it, so on every authenticated mobile page
          the last bit of content — often exactly the CTA/submit button a
          user needs — renders directly underneath the bar and can be
          unreachable. Reserving the space here, once, at the root fixes it
          site-wide instead of touching 100+ page files individually. */}
      <div className="pb-20 md:pb-0">
        <AuthenticatedRoutes />
      </div>
      <BottomNav />
    </>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AccessibilityProvider>
        <TooltipProvider>
          <UpgradeModalProvider>
            <AgeVerificationGate>
              <SkipLink />
              {/* 2026-08 SECURITY (Tony's fake-email report): sticky banner
                  for authenticated users with email_verified=false. Server
                  wall (requireEmailVerifiedApi) already blocks their API
                  calls; this ensures they see a clear message + one-tap
                  resend instead of confusing 403 toasts everywhere. */}
              <EmailVerifyBanner />
              {/* 2026-12-21: website only — continue the paid service picked in the Play app */}
              <ContinuePurchaseBanner />
              <NetworkStatus />
              <Toaster />
              <JobUnlockHost />
              <AdminQuickPanel />
              <FirebaseConnectionBanner />
              <SessionGuard />
              <DataConsentBanner />
              {/* 2026-11 (Tony): the "Add your WhatsApp number" popup is removed —
                  it interrupted people (including when signing out). Phone/M-Pesa
                  numbers are asked only where needed: on the payment screen. */}
              <main id="main-content" tabIndex={-1} className="pb-bottom-nav">
                <PlayPurchaseGate><Router /></PlayPurchaseGate>
              </main>
              <UpgradeModal />
              {/* 2026-11 signup redesign: keep the sign-up page free of floating
                  widgets (chat bubble, activity toast, install prompt, back
                  button) that overlapped the form on phones. */}
              <HideOnFocusedFlows>
                <LiveActivityFeed />
                <LazyNanjilaChatWidget />
                <InstallAppPrompt />
                <GlobalBackButton />
              </HideOnFocusedFlows>
              <GlobalPlanListener />
            </AgeVerificationGate>
          </UpgradeModalProvider>
        </TooltipProvider>
      </AccessibilityProvider>
    </QueryClientProvider>
  );
}

export default App;
