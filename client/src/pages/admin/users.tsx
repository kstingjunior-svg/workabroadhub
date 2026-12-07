import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import AdminLayout from "@/components/admin-layout";
import {
  Search, Settings, Check, X, Copy, CheckCheck,
  Crown, Zap, UserCheck, ShieldCheck, ShieldOff, AlertTriangle,
  Loader2, RefreshCw, ChevronLeft, ChevronRight, Users,
  History, CreditCard, CheckCircle, Clock, XCircle,
  Monitor, Wifi, ChevronDown, ChevronUp, Mail, Phone,
} from "lucide-react";

/* ─── Types ────────────────────────────────────────────────────────────────── */
interface User {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  role: string | null;
  plan: string | null;
  planDisplay: string | null;
  isActive: boolean;
  isAdmin: boolean;
  hasActiveSubscription: boolean;
  createdAt: string;
  lastActive: string | null;
}

interface PagedUsers {
  users: User[];
  totalUsers: number;
  totalPages: number;
  currentPage: number;
}

interface AdminStats {
  totalUsers: number;
  // 2026-06: 4-tier breakdown — free + 3 paid tiers (KES 99 / 1,000 / 4,500).
  // Legacy `basic` + `pro` fields kept for back-compat; new UI reads
  // trial/monthly/yearly directly.
  planBreakdown: {
    free:    number;
    trial:   number;
    monthly: number;
    yearly:  number;
    basic?:  number;
    pro?:    number;
  };
  missingPhone: number;
  signupStats: { today: number; thisWeek: number; thisMonth: number };
}

interface StuckPayment {
  paymentId: string;
  userId: string;
  amount: number;
  currency: string;
  transactionRef: string | null;
  createdAt: string;
  userEmail: string | null;
  userName: string | null;
  userPhone: string | null;
  currentPlan: string;
}

interface GrantResult {
  success: boolean;
  message: string;
  accountCreated?: boolean;
  user: { id: string; email: string | null; phone: string | null; name: string; plan: string; expiresAt: string };
}

// 2026-09 (Tony: "tell me if this user is already on Pro before I grant
// again") — result shape for GET /api/admin/manual-grant/lookup, the
// read-only pre-check the Manual Plan Grant form runs as the admin types.
interface GrantLookupResult {
  found: boolean;
  user?: { id: string; name: string; email: string | null; phone: string | null };
  plan?: {
    current: string;      // "free" | "trial" | "basic" | "monthly" | "yearly" | "pro" | "pro_referral"
    isActive: boolean;
    status: string | null;
    startDate: string | null;
    expiresAt: string | null;
  };
  recentGrants?: Array<{
    id: string;
    planId: string;
    amount: number;
    status: string;
    createdAt: string;
    adminGranted: boolean;
    grantedBy: string | null;
    note: string;
  }>;
  // 2026-09 (Tony's repeat-trial fix): unlike `plan.isActive`, this looks at
  // the account's FULL payment history, so it still flags a prior trial
  // even after that 24h trial has long since expired.
  trialHistory?: {
    everUsed: boolean;
    timesGranted: number;
    lastGrantedAt: string | null;
  };
}

const GRANT_PLAN_LABELS: Record<string, string> = {
  free:         "Free",
  trial:        "Trial (KES 99 / 24h)",
  basic:        "Basic",
  monthly:      "Monthly (KES 1,000 / 30d)",
  yearly:       "Yearly (KES 4,500 / 365d)",
  pro:          "Pro (KES 4,500 / 365d)",
  pro_referral: "Pro (referral)",
};

interface ActiveSessionRow {
  user_id: string;
  email: string | null;
  phone: string | null;
  first_name: string | null;
  last_name: string | null;
  plan: string | null;
  session_id: string;
  current_page: string | null;
  last_seen: string;
}

/* ─── Helpers ───────────────────────────────────────────────────────────────── */
function planBadge(plan: string | null | undefined) {
  const p = (plan || "free").toLowerCase();
  if (p === "pro") return (
    <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400 border-amber-200 dark:border-amber-700 gap-1 text-xs">
      <Crown className="h-3 w-3" /> Pro
    </Badge>
  );
  if (p === "basic") return (
    <Badge className="bg-primary/10 text-primary dark:bg-blue-900/30 dark:text-blue-400 border-primary/20 dark:border-blue-700 gap-1 text-xs">
      <Zap className="h-3 w-3" /> Basic
    </Badge>
  );
  return (
    <Badge variant="outline" className="text-muted-foreground gap-1 text-xs">
      <UserCheck className="h-3 w-3" /> Free
    </Badge>
  );
}

function fmtDate(iso: string | null | undefined) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" });
}

/* ─── Pagination component ──────────────────────────────────────────────────── */
function Pagination({
  page,
  totalPages,
  totalUsers,
  perPage,
  count,
  isLoading,
  onPage,
}: {
  page: number;
  totalPages: number;
  totalUsers: number;
  perPage: number;
  count: number;
  isLoading: boolean;
  onPage: (p: number) => void;
}) {
  if (totalPages <= 1) return null;

  // Build page number window (max 5 pills)
  const window = 5;
  let start = Math.max(1, page - Math.floor(window / 2));
  const end = Math.min(totalPages, start + window - 1);
  if (end - start + 1 < window) start = Math.max(1, end - window + 1);
  const pages = Array.from({ length: end - start + 1 }, (_, i) => start + i);

  const from = (page - 1) * perPage + 1;
  const to = Math.min(page * perPage, totalUsers);

  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3 border-t">
      <p className="text-xs text-muted-foreground order-2 sm:order-1">
        {isLoading ? "Loading…" : `Showing ${from}–${to} of ${totalUsers.toLocaleString()} users`}
      </p>
      <div className="flex items-center gap-1 order-1 sm:order-2">
        {/* Previous */}
        <Button
          variant="outline"
          size="sm"
          onClick={() => onPage(page - 1)}
          disabled={page === 1 || isLoading}
          data-testid="button-prev-page"
          className="h-8 px-3 gap-1"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Prev</span>
        </Button>

        {/* First page + ellipsis */}
        {start > 1 && (
          <>
            <Button variant="outline" size="sm" className="h-8 w-8 p-0 text-xs" onClick={() => onPage(1)} disabled={isLoading} data-testid="button-page-1">1</Button>
            {start > 2 && <span className="text-xs text-muted-foreground px-1">…</span>}
          </>
        )}

        {/* Page pills */}
        {pages.map(p => (
          <Button
            key={p}
            variant={p === page ? "default" : "outline"}
            size="sm"
            onClick={() => onPage(p)}
            disabled={isLoading}
            className="h-8 w-8 p-0 text-xs"
            data-testid={`button-page-${p}`}
          >
            {p}
          </Button>
        ))}

        {/* Last page + ellipsis */}
        {end < totalPages && (
          <>
            {end < totalPages - 1 && <span className="text-xs text-muted-foreground px-1">…</span>}
            <Button variant="outline" size="sm" className="h-8 w-8 p-0 text-xs" onClick={() => onPage(totalPages)} disabled={isLoading} data-testid={`button-page-${totalPages}`}>{totalPages}</Button>
          </>
        )}

        {/* Next */}
        <Button
          variant="outline"
          size="sm"
          onClick={() => onPage(page + 1)}
          disabled={page === totalPages || isLoading}
          data-testid="button-next-page"
          className="h-8 px-3 gap-1"
        >
          <span className="hidden sm:inline">Next</span>
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

/* ─── Main page ─────────────────────────────────────────────────────────────── */
export default function UsersPage() {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [planFilter, setPlanFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [editRole, setEditRole] = useState("USER");
  const [editStatus, setEditStatus] = useState("active");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Payment history viewer
  const [viewPaymentsUser, setViewPaymentsUser] = useState<User | null>(null);

  // Manual grant
  const [grantIdentifier, setGrantIdentifier] = useState("");
  // 2026-06: widened from "pro"-only to all four paid tiers so admin can
  // manually fix any failed activation regardless of what the user paid.
  // Each value maps to a server PLAN_DURATION entry, so the expiry is
  // computed correctly (24 h / 30 d / 365 d) from the activation moment.
  type GrantPlanId = "trial" | "monthly" | "yearly" | "pro";
  const [grantPlan, setGrantPlan] = useState<GrantPlanId>("yearly");
  const [grantReceipt, setGrantReceipt] = useState("");
  const [grantNote, setGrantNote] = useState("");
  const [grantResult, setGrantResult] = useState<GrantResult | null>(null);
  const [grantNotFound, setGrantNotFound] = useState(false);
  // 2026-09 (Tony's repeat-trial fix): the server now blocks a repeat KES 99
  // trial grant with 409 TRIAL_ALREADY_USED unless { force: true } is sent.
  // This checkbox is the admin's explicit, visible confirmation before we
  // ever set that flag — default false, and reset any time the identifier
  // or plan changes so a stale confirmation can't carry over to a new grant.
  const [grantForceTrialOverride, setGrantForceTrialOverride] = useState(false);

  // 2026-09 (Tony: "make it smart enough to know if this user is already on
  // Pro before I grant again") — debounce the identifier as it's typed, then
  // look up the account's CURRENT plan so the admin sees "already on Yearly,
  // expires 12 Mar" before they ever click Grant, instead of discovering a
  // double-grant after the fact.
  const [debouncedGrantIdentifier, setDebouncedGrantIdentifier] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebouncedGrantIdentifier(grantIdentifier.trim()), 400);
    return () => clearTimeout(t);
  }, [grantIdentifier]);

  // Pro subscriber dropdown
  const [proDropdownOpen, setProDropdownOpen] = useState(false);

  // Debounce search
  useEffect(() => {
    const t = setTimeout(() => { setDebouncedSearch(search); setPage(1); }, 350);
    return () => clearTimeout(t);
  }, [search]);

  // Reset page on filter change
  useEffect(() => { setPage(1); }, [planFilter, statusFilter]);

  const params = new URLSearchParams({
    search: debouncedSearch,
    plan: planFilter,
    status: statusFilter,
    page: String(page),
    limit: "20",
  }).toString();

  /* Queries */
  const { data: pagedData, isLoading, isFetching, isError, error, refetch } = useQuery<PagedUsers>({
    queryKey: ["/api/admin/users", debouncedSearch, planFilter, statusFilter, page],
    queryFn: async () => {
      const res = await fetch(`/api/admin/users?${params}`, { credentials: "include" });
      if (!res.ok) throw new Error(`Server error ${res.status}`);
      return res.json();
    },
    staleTime: 15_000,
    retry: 2,
  });

  const { data: stats } = useQuery<AdminStats>({
    queryKey: ["/api/admin/stats"],
    refetchInterval: 60_000,
    staleTime: 8_000,
  });

  const { data: stuckPayments, isLoading: stuckLoading, isFetching: stuckFetching, refetch: refetchStuck } = useQuery<StuckPayment[]>({
    queryKey: ["/api/admin/stuck-payments"],
    staleTime: 30_000,
  });

  // 2026-06 REAL-TIME PRESENCE: was polling /api/admin/active-sessions every
  // 30 s, which made the Live Sessions widget feel laggy and could show
  // stale-by-30-seconds data. Now subscribes to /ws/analytics — the server
  // pushes a presence_update event the moment any paid user joins or leaves,
  // and the admin Live Sessions panel updates instantly.
  //
  // HTTP fallback is kept (REST polling at 60 s) for the rare case where the
  // WebSocket can't connect (corporate proxy, browser plugin, etc.).
  const [livePaidSessions, setLivePaidSessions] = useState<ActiveSessionRow[]>([]);
  const [wsPresenceConnected, setWsPresenceConnected] = useState(false);
  // 2026-08 (Tony's "why 3 online here but 35 on landing?" confusion fix):
  // Server broadcasts totalOnline (every browser incl. anonymous) + paidOnline
  // (only PAID signed-in users). Capture both so the widget can show the
  // full picture — 'Paid users online: 3 (of 35 total visitors)' — instead
  // of a bare '3 online' number that read as 'only 3 people on the whole site'.
  const [presenceTotals, setPresenceTotals] = useState<{ totalOnline: number; paidOnline: number }>({ totalOnline: 0, paidOnline: 0 });
  useEffect(() => {
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${window.location.host}/ws/analytics`);
    let closed = false;
    ws.onopen = () => setWsPresenceConnected(true);
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === "presence_update" && Array.isArray(msg.paidUsers)) {
          // Capture the aggregate counts alongside the paid-users list
          if (typeof msg.totalOnline === "number" || typeof msg.paidOnline === "number") {
            setPresenceTotals({
              totalOnline: Number(msg.totalOnline) || 0,
              paidOnline:  Number(msg.paidOnline)  || 0,
            });
          }
          // 2026-08 FIX (Tony's "Just a small detour" on /admin/users):
          // The WS broadcast occasionally sent a paid user with a null or
          // malformed lastSeen. new Date(null).toISOString() is "1970-01-01…"
          // but new Date("bad string").toISOString() THROWS "Invalid time
          // value" — that exception crashed the whole admin page into the
          // global ErrorBoundary ("Just a small detour"). Safe-parse each
          // date + skip malformed rows.
          const safeIso = (v: any): string => {
            try {
              const d = v != null ? new Date(v) : new Date();
              if (isNaN(d.getTime())) return new Date().toISOString();
              return d.toISOString();
            } catch { return new Date().toISOString(); }
          };
          setLivePaidSessions(
            msg.paidUsers
              .filter((p: any) => p && typeof p.userId === "string" && p.userId.length > 0)
              .map((p: any) => ({
                user_id:      p.userId,
                email:        p.email ?? null,
                phone:        p.phone ?? null,
                first_name:   p.firstName ?? null,
                last_name:    p.lastName ?? null,
                plan:         p.planId ?? "free",
                session_id:   p.userId, // one row per user, key by userId
                current_page: p.currentPage ?? "",
                last_seen:    safeIso(p.lastSeen),
              }))
          );
        }
      } catch (err) {
        // Malformed message or shape mismatch — never bubble to ErrorBoundary.
        console.warn("[admin/users] presence_update parse failed (non-fatal):", (err as any)?.message);
      }
    };
    ws.onclose = () => { setWsPresenceConnected(false); };
    ws.onerror = () => { setWsPresenceConnected(false); };
    return () => { closed = true; try { ws.close(); } catch {} };
  }, []);

  // REST fallback — only used when WebSocket can't connect. Slow poll (60 s).
  const { data: _raw_liveSessions, refetch: refetchLive } = useQuery<ActiveSessionRow[]>({
    queryKey: ["/api/admin/active-sessions"],
    refetchInterval: wsPresenceConnected ? false : 60_000,
    staleTime: 30_000,
    enabled: !wsPresenceConnected,
  });
  const liveSessions: ActiveSessionRow[] =
    livePaidSessions.length > 0 ? livePaidSessions :
    (Array.isArray(_raw_liveSessions) ? _raw_liveSessions : []);

  const { data: userPayments, isLoading: userPaymentsLoading } = useQuery<any[]>({
    queryKey: ["/api/admin/users", viewPaymentsUser?.id, "payments"],
    queryFn: async () => {
      if (!viewPaymentsUser) return [];
      const res = await fetch(`/api/admin/users/${viewPaymentsUser.id}/payments`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load payments");
      return res.json();
    },
    enabled: !!viewPaymentsUser,
    staleTime: 10_000,
  });

  interface ProSubscriber {
    id: string;
    name: string | null;
    email: string;
    phone: string | null;
    startDate: string | null;
    endDate: string | null;
    plan: string | null;
    // 2026-06: amountPaid now comes from the latest real M-Pesa payment
    // (not the subscription row), and paymentSource is "mpesa" if they
    // really paid, "manual_grant" if admin granted without payment.
    amountPaid: number | null;
    paymentMethod: string | null;
    paymentSource?: "mpesa" | "manual_grant";
    mpesaCode?: string | null;
    paidAt?: string | null;
    subscriptionId?: string;  // 2026-06: used by the Delete-duplicate button
  }
  const { data: proSubscribers, isLoading: proSubLoading } = useQuery<ProSubscriber[]>({
    queryKey: ["/api/admin/pro-subscribers"],
    enabled: proDropdownOpen,
    staleTime: 60_000,
  });

  const users = pagedData?.users ?? [];
  const totalUsers = stats?.totalUsers ?? pagedData?.totalUsers ?? 0;
  const totalPages = pagedData?.totalPages ?? 1;

  // Manual Plan Grant pre-check — read-only, fires as the admin types (once
  // there's enough to search on) and again whenever they clear grantResult
  // to grant another. Skipped once a grant just succeeded (grantResult set)
  // since the identifier field is hidden behind the success panel then.
  const { data: grantLookup, isFetching: grantLookupFetching } = useQuery<GrantLookupResult>({
    queryKey: ["/api/admin/manual-grant/lookup", debouncedGrantIdentifier],
    queryFn: async () => {
      const res = await fetch(`/api/admin/manual-grant/lookup?identifier=${encodeURIComponent(debouncedGrantIdentifier)}`, { credentials: "include" });
      if (!res.ok) throw new Error(`Lookup failed (${res.status})`);
      return res.json();
    },
    enabled: debouncedGrantIdentifier.length >= 3 && !grantResult,
    staleTime: 10_000,
    retry: 1,
  });

  /* Mutations */
  async function doGrant(createIfNotFound = false): Promise<GrantResult> {
    const res = await apiRequest("POST", "/api/admin/manual-grant", {
      identifier: grantIdentifier.trim(),
      planId: grantPlan,
      receipt: grantReceipt.trim() || undefined,
      note: grantNote.trim() || "Manual grant via admin panel",
      createIfNotFound,
      // 2026-09: only ever true when the admin has explicitly ticked the
      // "grant anyway" box below the trial-already-used warning.
      force: grantPlan === "trial" ? grantForceTrialOverride : undefined,
    });
    return res.json();
  }

  const manualGrantMutation = useMutation({
    mutationFn: () => doGrant(false),
    onSuccess: (data) => {
      setGrantResult(data);
      setGrantNotFound(false);
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/stats"] });
      toast({ title: "Plan granted", description: data.message });
      setGrantIdentifier(""); setGrantReceipt(""); setGrantNote(""); setGrantForceTrialOverride(false);
    },
    onError: (err: any) => {
      const msg: string = err.message || "";
      const isNotFound = msg.includes("No account found") && grantIdentifier.trim().includes("@");
      if (isNotFound) {
        setGrantNotFound(true);
      } else {
        setGrantNotFound(false);
        toast({ title: "Grant failed", description: msg || "Could not grant plan", variant: "destructive" });
      }
    },
  });

  const createAndGrantMutation = useMutation({
    mutationFn: () => doGrant(true),
    onSuccess: (data) => {
      setGrantResult(data);
      setGrantNotFound(false);
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/stats"] });
      toast({
        title: data.accountCreated ? "Account created & Pro granted" : "Plan granted",
        description: data.message,
      });
      setGrantIdentifier(""); setGrantReceipt(""); setGrantNote("");
    },
    onError: (err: any) => {
      toast({ title: "Grant failed", description: err.message || "Could not create account", variant: "destructive" });
    },
  });

  const activateSingleMutation = useMutation({
    mutationFn: async ({ paymentId, planId }: { paymentId: string; planId: string }) => {
      const res = await apiRequest("POST", `/api/admin/stuck-payments/${paymentId}/activate`, { planId });
      return res.json();
    },
    onSuccess: (data) => {
      toast({ title: "Plan activated", description: data.message });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/stuck-payments"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
    },
    onError: (err: any) => toast({ title: "Activation failed", description: err.message, variant: "destructive" }),
  });

  const activateAllMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/stuck-payments/activate-all", { planId: "pro" });
      return res.json();
    },
    onSuccess: (data) => {
      toast({ title: `${data.activated} plans activated`, description: `Processed ${data.total} stuck payments.` });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/stuck-payments"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/stats"] });
    },
    onError: (err: any) => toast({ title: "Bulk activation failed", description: err.message, variant: "destructive" }),
  });

  const updateUserMutation = useMutation({
    mutationFn: async ({ userId, data }: { userId: string; data: any }) =>
      apiRequest("PATCH", `/api/admin/users/${userId}/status`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      toast({ title: "User updated" });
      setSelectedUser(null);
    },
    onError: () => toast({ title: "Failed to update user", variant: "destructive" }),
  });

  const upgradePlanMutation = useMutation({
    mutationFn: async ({ userId, plan }: { userId: string; plan: string }) =>
      apiRequest("PATCH", `/api/admin/users/${userId}/plan`, { plan }),
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      toast({ title: `Plan updated to ${vars.plan}` });
      setSelectedUser(null);
    },
    onError: () => toast({ title: "Failed to update plan", variant: "destructive" }),
  });

  const setAdminMutation = useMutation({
    mutationFn: async ({ userId, isAdmin }: { userId: string; isAdmin: boolean }) => {
      const res = await apiRequest("PATCH", `/api/admin/users/${userId}/set-admin`, { isAdmin });
      return res.json();
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      setSelectedUser(prev => prev ? { ...prev, isAdmin: vars.isAdmin } : prev);
      toast({ title: vars.isAdmin ? "Admin access granted" : "Admin access revoked" });
    },
    onError: (err: any) => toast({ title: "Failed to update admin status", description: err.message, variant: "destructive" }),
  });

  const copyId = (id: string) => {
    navigator.clipboard.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const counts = {
    total:   stats?.totalUsers ?? totalUsers,
    free:    stats?.planBreakdown?.free    ?? 0,
    trial:   stats?.planBreakdown?.trial   ?? 0,
    monthly: stats?.planBreakdown?.monthly ?? 0,
    yearly:  stats?.planBreakdown?.yearly  ?? 0,
  };
  // 2026-06 revenue at-a-glance: how much each tier has billed (active users
  // × tier price). Helps Tony see at month-end which tier is bringing
  // the most money in — "is the KES 99 trial a converter or a leak?".
  const tierRevenue = {
    trial:   counts.trial   * 99,
    monthly: counts.monthly * 1000,
    yearly:  counts.yearly  * 4500,
  };
  const totalActiveRevenue = tierRevenue.trial + tierRevenue.monthly + tierRevenue.yearly;
  const fmtKes = (n: number) =>
    n >= 1_000_000 ? `KES ${(n / 1_000_000).toFixed(2)}M`
    : n >= 1_000     ? `KES ${(n / 1_000).toFixed(0)}K`
    : `KES ${n.toLocaleString("en-KE")}`;

  return (
    <AdminLayout title="Users">
      <div className="space-y-5">

        {/* ── Header: total users ─────────────────────────────────────────── */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
              <Users className="h-5 w-5 text-primary" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-foreground" data-testid="text-total-users">
                {isLoading && counts.total === 0 ? <Skeleton className="h-7 w-20 inline-block" /> : counts.total.toLocaleString()}
              </h1>
              <p className="text-sm text-muted-foreground">
                Total registered users
                {stats?.signupStats && (
                  <> · <span className="text-green-600 dark:text-green-400 font-medium">+{stats.signupStats.today} today</span></>
                )}
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
            data-testid="button-refresh-users"
            className="gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>

        {/* ── Plan breakdown — 4 tiers ─────────────────────────────────────
            Founder ask 2026-06: drop the meaningless "Basic / Pro" split
            and show the 4 real revenue buckets so we can see at a glance
            which tier is paying the bills. Each card shows:
              - the count (registered users on that tier)
              - the tier name + price label
              - active billable amount (count × tier price)
            Yearly card stays clickable to expand the subscriber list. */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">

          {/* Free */}
          <Card className="hover:shadow-sm transition-shadow">
            <CardContent className="p-4">
              <p className="text-2xl font-bold text-muted-foreground tabular-nums" data-testid="count-free">
                {counts.free.toLocaleString()}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5 flex items-center gap-1">
                <UserCheck className="h-3 w-3" />
                <span className="font-semibold">Free</span>
              </p>
              <p className="text-[10px] text-muted-foreground/70 mt-1">No active plan</p>
            </CardContent>
          </Card>

          {/* KES 99 / Trial */}
          <Card className="border-emerald-200 dark:border-emerald-800 hover:shadow-sm transition-shadow">
            <CardContent className="p-4">
              <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums" data-testid="count-trial">
                {counts.trial.toLocaleString()}
              </p>
              <p className="text-xs text-emerald-700 dark:text-emerald-300 mt-0.5 flex items-center gap-1">
                <Zap className="h-3 w-3" />
                <span className="font-semibold">KES 99 · 24h trial</span>
              </p>
              <p className="text-[10px] text-emerald-700/80 dark:text-emerald-300/70 mt-1 font-mono tabular-nums">
                {fmtKes(tierRevenue.trial)} active
              </p>
            </CardContent>
          </Card>

          {/* KES 1,000 / Monthly */}
          <Card className="border-primary/20 dark:border-blue-800 hover:shadow-sm transition-shadow">
            <CardContent className="p-4">
              <p className="text-2xl font-bold text-primary dark:text-blue-400 tabular-nums" data-testid="count-monthly">
                {counts.monthly.toLocaleString()}
              </p>
              <p className="text-xs text-primary dark:text-blue-300 mt-0.5 flex items-center gap-1">
                <Zap className="h-3 w-3" />
                <span className="font-semibold">KES 1,000 · 30 days</span>
              </p>
              <p className="text-[10px] text-blue-700/80 dark:text-blue-300/70 mt-1 font-mono tabular-nums">
                {fmtKes(tierRevenue.monthly)} active
              </p>
            </CardContent>
          </Card>

          {/* KES 4,500 / Yearly — clickable, expands the Pro subscriber list */}
          <Card
            className="border-amber-200 dark:border-amber-800 cursor-pointer hover:shadow-sm hover:border-amber-400 dark:hover:border-amber-600 transition-all select-none"
            onClick={() => setProDropdownOpen(o => !o)}
            data-testid="card-pro-toggle"
          >
            <CardContent className="p-4">
              <p className="text-2xl font-bold text-amber-700 dark:text-amber-400 tabular-nums" data-testid="count-yearly">
                {counts.yearly.toLocaleString()}
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5 flex items-center gap-1">
                <Crown className="h-3 w-3" />
                <span className="font-semibold">KES 4,500 · 365 days</span>
                {proDropdownOpen ? <ChevronUp className="h-3 w-3 ml-auto" /> : <ChevronDown className="h-3 w-3 ml-auto" />}
              </p>
              <p className="text-[10px] text-amber-700/80 dark:text-amber-300/70 mt-1 font-mono tabular-nums">
                {fmtKes(tierRevenue.yearly)} active · tap to view list
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Total active billable amount across all 3 paid tiers */}
        {totalActiveRevenue > 0 && (
          <div className="text-xs text-muted-foreground flex items-center justify-end gap-1.5">
            <span>Active subscription value across all tiers:</span>
            <span className="font-bold text-foreground tabular-nums">{fmtKes(totalActiveRevenue)}</span>
          </div>
        )}

        {/* ── Pro Subscriber List ──────────────────────────────────────────── */}
        {proDropdownOpen && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-card shadow-md overflow-hidden" data-testid="panel-pro-subscribers">
            <div className="flex items-center gap-2 px-4 py-3 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-100 dark:border-amber-800">
              <Crown className="h-4 w-4 text-amber-500" />
              <span className="text-sm font-semibold text-amber-800 dark:text-amber-200">Active Pro Subscribers</span>
              {!proSubLoading && proSubscribers && (
                <Badge className="ml-1 text-[10px] px-1.5 py-0 h-4 bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300 border border-amber-200 dark:border-amber-700">
                  {proSubscribers.length} total
                </Badge>
              )}
            </div>

            {proSubLoading ? (
              <div className="p-4 space-y-2">
                {[1, 2, 3, 4, 5].map(i => <Skeleton key={i} className="h-10 w-full rounded-lg" />)}
              </div>
            ) : !proSubscribers || proSubscribers.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">No active Pro subscribers found.</p>
            ) : (
              <div className="max-h-96 overflow-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-card border-b border-border">
                    <tr>
                      <th className="text-left px-4 py-2 font-semibold text-muted-foreground">#</th>
                      <th className="text-left px-4 py-2 font-semibold text-muted-foreground">Name</th>
                      <th className="text-left px-4 py-2 font-semibold text-muted-foreground">Email</th>
                      <th className="text-left px-4 py-2 font-semibold text-muted-foreground hidden sm:table-cell">Phone</th>
                      <th className="text-right px-4 py-2 font-semibold text-muted-foreground hidden md:table-cell">Paid</th>
                      <th className="text-right px-4 py-2 font-semibold text-muted-foreground">Expires</th>
                      <th className="text-right px-4 py-2 font-semibold text-muted-foreground hidden lg:table-cell">Method</th>
                      {/* 2026-06: per-row delete for duplicates */}
                      <th className="text-right px-4 py-2 font-semibold text-muted-foreground"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {proSubscribers.map((sub, idx) => (
                      <tr key={sub.id} className="hover:bg-muted/40 transition-colors" data-testid={`row-pro-sub-${idx}`}>
                        <td className="px-4 py-2.5 text-muted-foreground">{idx + 1}</td>
                        <td className="px-4 py-2.5 font-medium max-w-[140px] truncate">{sub.name || "—"}</td>
                        <td className="px-4 py-2.5 text-muted-foreground max-w-[180px] truncate">
                          <a href={`mailto:${sub.email}`} className="hover:text-amber-600 transition-colors flex items-center gap-1">
                            <Mail className="h-2.5 w-2.5 shrink-0" />{sub.email}
                          </a>
                        </td>
                        <td className="px-4 py-2.5 text-muted-foreground hidden sm:table-cell">
                          {sub.phone
                            ? <span className="flex items-center gap-1"><Phone className="h-2.5 w-2.5" />{sub.phone}</span>
                            : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold hidden md:table-cell">
                          {/* 2026-06: never show an empty dash. If we have
                              the real M-Pesa amount, show it. If not, say
                              "Manual grant" honestly. Truth on the page. */}
                          {sub.amountPaid != null ? (
                            <span className="text-green-600 dark:text-green-400">
                              KES {Number(sub.amountPaid).toLocaleString()}
                            </span>
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400 text-[11px] font-medium" title="No M-Pesa payment found — granted manually by admin">
                              Manual grant
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right text-muted-foreground whitespace-nowrap">
                          {sub.endDate
                            ? new Date(sub.endDate).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })
                            : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right capitalize text-muted-foreground hidden lg:table-cell">
                          {sub.paymentMethod || (sub.paymentSource === "manual_grant" ? "Admin" : "—")}
                        </td>
                        {/* 2026-06: Delete duplicate. Marks the
                            subscription row as expired, leaves payment +
                            audit history intact. Used by Tony to clean up
                            Geoffrey-style duplicates. */}
                        <td className="px-4 py-2.5 text-right">
                          <button
                            onClick={async () => {
                              if (!sub.subscriptionId) return;
                              const ok = window.confirm(
                                `Remove this subscription row for ${sub.name || sub.email}?\n\n` +
                                `The user keeps any other active subscriptions they have. ` +
                                `Payment + audit history is preserved. This is reversible by the admin.`
                              );
                              if (!ok) return;
                              try {
                                const res = await apiRequest(
                                  "DELETE",
                                  `/api/admin/subscriptions/${sub.subscriptionId}`,
                                  { reason: "admin duplicate cleanup from Pro list" }
                                );
                                const data = await res.json();
                                toast({
                                  title: "Subscription removed",
                                  description: data.remainingActiveSubscriptions === 0
                                    ? "User is now Free."
                                    : `${data.remainingActiveSubscriptions} other active subscription(s) kept.`,
                                });
                                queryClient.invalidateQueries({ queryKey: ["/api/admin/pro-subscribers"] });
                                queryClient.invalidateQueries({ queryKey: ["/api/admin/stats"] });
                              } catch (err: any) {
                                toast({
                                  title: "Couldn't remove",
                                  description: err?.message || "Try again",
                                  variant: "destructive",
                                });
                              }
                            }}
                            disabled={!sub.subscriptionId}
                            className="text-xs font-medium text-rose-700 hover:text-rose-900 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/30 px-2 py-1 rounded transition-colors disabled:opacity-30"
                            data-testid={`btn-delete-sub-${sub.id}`}
                            title="Remove this subscription row (duplicate cleanup)"
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ── Live Sessions ──────────────────────────────────────────────── */}
        <Card className="border-green-200 dark:border-green-800 bg-green-50/30 dark:bg-green-950/10">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-green-500" />
                </span>
                Paid Users Online
                <Badge className="ml-1 bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300 border-green-200 dark:border-green-700 text-xs">
                  {presenceTotals.paidOnline || liveSessions.length} paid
                </Badge>
                {presenceTotals.totalOnline > 0 && (
                  <Badge variant="outline" className="ml-1 text-xs text-muted-foreground">
                    of {presenceTotals.totalOnline} total
                  </Badge>
                )}
              </CardTitle>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => refetchLive()}
                className="h-7 px-2 gap-1.5 text-xs text-muted-foreground"
                data-testid="button-refresh-live"
              >
                <RefreshCw className="h-3 w-3" />
                Refresh
              </Button>
            </div>
            <CardDescription className="text-xs">
              Paying customers browsing right now (list below).
              {presenceTotals.totalOnline > 0 && (
                <> Total site visitors (incl. anonymous):{" "}
                <strong>{presenceTotals.totalOnline}</strong> — most are free/anonymous browsers on the landing, country hubs, blog, and tools.</>
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {liveSessions.length === 0 ? (
              <p className="text-xs text-muted-foreground px-6 pb-4 flex items-center gap-1.5">
                <Wifi className="h-3.5 w-3.5" />
                No active sessions at the moment
              </p>
            ) : (
              <div className="divide-y divide-border">
                {liveSessions.map((s) => {
                  const name = [s.first_name, s.last_name].filter(Boolean).join(" ") || s.email || "Unknown";
                  const seenMs = new Date(s.last_seen).getTime();
                  const diffSec = Math.floor((Date.now() - seenMs) / 1000);
                  const ago = diffSec < 60 ? `${diffSec}s ago` : `${Math.floor(diffSec / 60)}m ago`;
                  return (
                    <div
                      key={s.session_id}
                      className="flex items-center gap-3 px-6 py-2.5"
                      data-testid={`row-live-session-${s.session_id}`}
                    >
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-foreground truncate" data-testid={`text-session-email-${s.session_id}`}>
                          {name}
                        </p>
                        <p className="text-xs text-muted-foreground truncate">
                          {s.email}{s.phone ? ` · ${s.phone}` : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <Monitor className="h-3 w-3 text-muted-foreground shrink-0" />
                        <span
                          className="text-xs text-muted-foreground truncate font-mono"
                          data-testid={`text-session-page-${s.session_id}`}
                        >
                          {s.current_page || "—"}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {planBadge(s.plan)}
                        <span className="text-[11px] text-muted-foreground whitespace-nowrap" data-testid={`text-session-seen-${s.session_id}`}>
                          {ago}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* ── Manual Plan Grant ──────────────────────────────────────────── */}
        <Card className="border-amber-200 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-900/10">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck className="h-4 w-4 text-amber-600" />
              Manual Plan Grant
            </CardTitle>
            <CardDescription className="text-xs">
              User paid but system didn't recognise them? Look up by email or phone and grant the plan immediately.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {grantResult ? (
              <div className="rounded-lg bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 p-4 space-y-2">
                <p className="font-semibold text-green-700 dark:text-green-400 flex items-center gap-1.5 text-sm">
                  <Check className="h-4 w-4" /> {grantResult.accountCreated
                    ? `Account created & ${grantResult.user.plan} plan granted`
                    : "Plan granted"}
                </p>
                <div className="text-xs space-y-1 text-muted-foreground">
                  <p><strong className="text-foreground">{grantResult.user.name}</strong> · {grantResult.user.email ?? grantResult.user.phone ?? "—"}</p>
                  <p>Plan: <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400 capitalize text-xs">{grantResult.user.plan}</Badge></p>
                  <p>Expires: {new Date(grantResult.user.expiresAt).toLocaleDateString("en-KE")}</p>
                  {grantResult.accountCreated && (
                    <p className="text-orange-700 dark:text-orange-400 font-medium mt-1">
                      Account was created. Tell this person to sign in using their email and set a password.
                    </p>
                  )}
                </div>
                <Button variant="outline" size="sm" onClick={() => setGrantResult(null)} data-testid="button-grant-another">
                  Grant another
                </Button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="grant-identifier" className="text-xs">Email or Phone <span className="text-destructive">*</span></Label>
                  <Input id="grant-identifier" value={grantIdentifier} onChange={e => { setGrantIdentifier(e.target.value); setGrantNotFound(false); setGrantForceTrialOverride(false); }} placeholder="user@email.com or 0712…" data-testid="input-grant-identifier" />
                  {/* 2026-09: live pre-check so the admin sees the account's
                      CURRENT plan before clicking Grant — no more finding out
                      after the fact that this was a repeat grant. */}
                  {grantIdentifier.trim().length >= 3 && (
                    <div data-testid="text-grant-lookup-status">
                      {grantLookupFetching && !grantLookup ? (
                        <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                          <Loader2 className="h-3 w-3 animate-spin" /> Checking existing plan…
                        </p>
                      ) : grantLookup?.found && grantLookup.plan?.isActive ? (
                        <div className="rounded-md border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 px-2.5 py-2 space-y-1 mt-0.5">
                          <p className="text-[11px] font-semibold text-red-700 dark:text-red-400 flex items-center gap-1">
                            <AlertTriangle className="h-3 w-3 shrink-0" /> Already on an active plan
                          </p>
                          <p className="text-[11px] text-red-700/90 dark:text-red-300/90 leading-snug">
                            <strong>{grantLookup.user?.name}</strong> is on{" "}
                            <span className="font-medium">{GRANT_PLAN_LABELS[grantLookup.plan.current] ?? grantLookup.plan.current}</span>
                            {grantLookup.plan.expiresAt && (
                              <> — expires {new Date(grantLookup.plan.expiresAt).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })}</>
                            )}.
                          </p>
                          {grantLookup.recentGrants && grantLookup.recentGrants.length > 0 && (
                            <p className="text-[10px] text-red-700/70 dark:text-red-300/70 leading-snug">
                              Last grant: {new Date(grantLookup.recentGrants[0].createdAt).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })}
                              {" · "}{grantLookup.recentGrants[0].adminGranted ? "manual admin grant" : "paid via M-Pesa"}
                              {grantLookup.recentGrants[0].note ? ` — "${grantLookup.recentGrants[0].note}"` : ""}
                            </p>
                          )}
                        </div>
                      ) : grantLookup?.found ? (
                        <p className="text-[11px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1 mt-0.5">
                          <CheckCircle className="h-3 w-3 shrink-0" /> {grantLookup.user?.name} found — no active plan (Free). Safe to grant.
                        </p>
                      ) : grantLookup && !grantLookup.found ? (
                        <p className="text-[11px] text-muted-foreground flex items-center gap-1 mt-0.5">
                          <Clock className="h-3 w-3 shrink-0" /> No account yet for this email/phone — you'll be offered to create one.
                        </p>
                      ) : null}
                    </div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="grant-plan" className="text-xs">Plan</Label>
                  <Select value={grantPlan} onValueChange={v => { setGrantPlan(v as GrantPlanId); setGrantForceTrialOverride(false); }}>
                    <SelectTrigger id="grant-plan" data-testid="select-grant-plan"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="trial">Trial — KES 99 / 24 hours</SelectItem>
                      <SelectItem value="monthly">Monthly — KES 1,000 / 30 days</SelectItem>
                      <SelectItem value="yearly">Yearly — KES 4,500 / 365 days</SelectItem>
                      <SelectItem value="pro">Pro — KES 4,500 / 365 days (alias)</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-[10px] text-muted-foreground leading-tight">
                    Expiry is set from the activation moment — pick the tier matching what they paid.
                  </p>
                  {/* 2026-09 (Tony's repeat-trial fix): fires off the account's FULL
                      history, not just its current plan, so this still warns after
                      the 24h trial has already expired — which is exactly when a
                      support message asking to "reactivate" tends to arrive. */}
                  {grantPlan === "trial" && grantLookup?.found && grantLookup.trialHistory?.everUsed && (
                    <div className="rounded-md border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 px-2.5 py-2 space-y-1.5 mt-1" data-testid="warning-trial-already-used">
                      <p className="text-[11px] font-semibold text-red-700 dark:text-red-400 flex items-center gap-1">
                        <AlertTriangle className="h-3 w-3 shrink-0" /> Trial already used {grantLookup.trialHistory.timesGranted > 1 ? `(${grantLookup.trialHistory.timesGranted}×)` : ""}
                      </p>
                      <p className="text-[11px] text-red-700/90 dark:text-red-300/90 leading-snug">
                        <strong>{grantLookup.user?.name}</strong> already received the one-time KES 99 trial
                        {grantLookup.trialHistory.lastGrantedAt && (
                          <> (last {new Date(grantLookup.trialHistory.lastGrantedAt).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })})</>
                        )}. Granting another trial repeats the exact bypass Tony flagged — pick <strong>Monthly (KES 1,000)</strong> or <strong>Yearly (KES 4,500)</strong> instead.
                      </p>
                      <label className="flex items-center gap-1.5 text-[11px] text-red-700 dark:text-red-400 pt-0.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={grantForceTrialOverride}
                          onChange={e => setGrantForceTrialOverride(e.target.checked)}
                          data-testid="checkbox-force-trial-override"
                        />
                        I understand — grant another trial anyway (rare; e.g. correcting our own error)
                      </label>
                    </div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="grant-receipt" className="text-xs">Receipt <span className="text-muted-foreground">(optional)</span></Label>
                  <Input id="grant-receipt" value={grantReceipt} onChange={e => setGrantReceipt(e.target.value)} placeholder="QHX9K2ABCD" data-testid="input-grant-receipt" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="grant-note" className="text-xs">Note <span className="text-muted-foreground">(optional)</span></Label>
                  <Input id="grant-note" value={grantNote} onChange={e => setGrantNote(e.target.value)} placeholder="User called in, receipt confirmed" data-testid="input-grant-note" />
                </div>
                <div className="sm:col-span-2 flex flex-col gap-2">
                  <p className="text-xs text-amber-700 dark:text-amber-400 bg-amber-100 dark:bg-amber-900/30 rounded px-3 py-2 flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    This activates the plan immediately and creates an audit log entry.
                  </p>
                  {grantNotFound && (
                    <div className="rounded-lg border border-orange-300 dark:border-orange-700 bg-orange-50 dark:bg-orange-950/30 p-3 space-y-2">
                      <p className="text-xs text-orange-800 dark:text-orange-300 font-medium">
                        No account found for <strong>{grantIdentifier.trim()}</strong>. This person has not signed up yet.
                      </p>
                      <p className="text-xs text-muted-foreground">
                        You can create an account for them and grant Pro immediately. They can then sign in with this email to access their plan.
                      </p>
                      <Button
                        onClick={() => createAndGrantMutation.mutate()}
                        disabled={createAndGrantMutation.isPending}
                        data-testid="button-create-and-grant"
                        className="bg-orange-600 hover:bg-orange-700 text-white text-xs h-8"
                        size="sm"
                      >
                        {createAndGrantMutation.isPending
                          ? <><Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />Creating…</>
                          : <><Crown className="h-3.5 w-3.5 mr-1.5" />Create Account & Grant {
                              grantPlan === "trial"   ? "Trial" :
                              grantPlan === "monthly" ? "Monthly" :
                              grantPlan === "yearly"  ? "Yearly" : "Pro"
                            }</>}
                      </Button>
                    </div>
                  )}
                  <Button
                    onClick={() => { setGrantNotFound(false); manualGrantMutation.mutate(); }}
                    disabled={
                      !grantIdentifier.trim() ||
                      manualGrantMutation.isPending ||
                      // 2026-09: can't submit a repeat trial grant until the admin
                      // has explicitly ticked the override checkbox above.
                      (grantPlan === "trial" && !!grantLookup?.found && !!grantLookup.trialHistory?.everUsed && !grantForceTrialOverride)
                    }
                    data-testid="button-grant-plan"
                    className="bg-amber-600 hover:bg-amber-700 text-white self-start"
                  >
                    {manualGrantMutation.isPending
                      ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Granting…</>
                      : <><Crown className="h-4 w-4 mr-2" />Grant {
                          grantPlan === "trial"   ? "Trial (KES 99 — 24 hrs)"   :
                          grantPlan === "monthly" ? "Monthly (KES 1,000 — 30 d)" :
                          grantPlan === "yearly"  ? "Yearly (KES 4,500 — 365 d)" :
                                                    "Pro (KES 4,500 — 365 d)"
                        }</>
                    }
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* ── Stuck payments ─────────────────────────────────────────────── */}
        {((stuckPayments && stuckPayments.length > 0) || stuckLoading) && (
          <Card className="border-orange-300 dark:border-orange-700 bg-orange-50 dark:bg-orange-950/20">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-orange-500" />
                  <CardTitle className="text-sm font-semibold text-orange-800 dark:text-orange-300">
                    Stuck M-Pesa Payments
                    {stuckPayments && <Badge className="ml-2 bg-orange-200 text-orange-800 dark:bg-orange-800/40 dark:text-orange-200 text-xs">{stuckPayments.length}</Badge>}
                  </CardTitle>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => refetchStuck()} disabled={stuckFetching} data-testid="button-refresh-stuck" className="border-orange-300 text-orange-700 hover:bg-orange-100 dark:border-orange-700 dark:text-orange-300 h-7 text-xs gap-1">
                    <RefreshCw className={`h-3 w-3 ${stuckFetching ? "animate-spin" : ""}`} />Refresh
                  </Button>
                  <Button size="sm" onClick={() => activateAllMutation.mutate()} disabled={activateAllMutation.isPending || !stuckPayments?.length} data-testid="button-activate-all-stuck" className="bg-orange-600 hover:bg-orange-700 text-white h-7 text-xs gap-1">
                    {activateAllMutation.isPending ? <><Loader2 className="h-3 w-3 animate-spin" />Activating…</> : <><Crown className="h-3 w-3" />Activate All</>}
                  </Button>
                </div>
              </div>
              <CardDescription className="text-orange-700 dark:text-orange-400 text-xs mt-1">
                M-Pesa STK callback failed — users paid but plan was never activated.
                Total: KES {stuckPayments?.reduce((s, p) => s + (p.amount || 0), 0).toLocaleString() ?? "—"}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {stuckLoading ? (
                <div className="p-4 space-y-2">{[1,2,3].map(i => <Skeleton key={i} className="h-10 w-full" />)}</div>
              ) : (
                <div className="divide-y divide-orange-100 dark:divide-orange-900/40">
                  {stuckPayments?.map(sp => (
                    <div key={sp.paymentId} className="flex items-center justify-between gap-3 p-3 hover:bg-orange-50/60 dark:hover:bg-orange-900/10" data-testid={`row-stuck-${sp.paymentId}`}>
                      <div className="min-w-0">
                        {/* 2026-08 FIX (Tony's "Just a small detour" on /admin/users):
                            sp.userId can be NULL for orphan payments (e.g. M-Pesa
                            landed without a matching user record). Unguarded .slice
                            threw "Cannot read properties of null (reading 'slice')"
                            inside Array.map → crashed the entire admin page into the
                            global ErrorBoundary. Optional-chain + fallback keeps
                            the row visible so admins can still see + investigate. */}
                        <p className="text-sm font-medium truncate">{sp.userName || (sp.userId?.slice(0, 10) ?? "orphan") + "…"}</p>
                        <p className="text-xs text-muted-foreground truncate">{sp.userEmail ?? sp.userPhone ?? "—"} · KES {(sp.amount ?? 0).toLocaleString()}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {planBadge(sp.currentPlan)}
                        <Button size="sm" variant="outline" onClick={() => activateSingleMutation.mutate({ paymentId: sp.paymentId, planId: "pro" })} disabled={activateSingleMutation.isPending} data-testid={`button-activate-stuck-${sp.paymentId}`} className="h-7 text-xs border-orange-300 text-orange-700 hover:bg-orange-100 dark:border-orange-700 dark:text-orange-300">
                          Activate
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* ── Filters ────────────────────────────────────────────────────── */}
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <Input placeholder="Search by email, phone or name…" value={search} onChange={e => setSearch(e.target.value)} className="pl-10" data-testid="input-search-users" />
          </div>
          <Select value={planFilter} onValueChange={setPlanFilter}>
            <SelectTrigger className="w-full sm:w-36" data-testid="select-plan-filter"><SelectValue placeholder="Plan" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Plans</SelectItem>
              <SelectItem value="free">Free</SelectItem>
              <SelectItem value="basic">Basic</SelectItem>
              <SelectItem value="pro">Pro</SelectItem>
              <SelectItem value="paid">Paid (any)</SelectItem>
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-full sm:w-36" data-testid="select-status-filter"><SelectValue placeholder="Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="inactive">Inactive</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* ── Error state ────────────────────────────────────────────────── */}
        {isError && (
          <div className="flex items-center justify-between gap-4 rounded-lg border border-destructive/30 bg-destructive/5 p-4">
            <div className="flex items-center gap-3">
              <AlertTriangle className="h-5 w-5 text-destructive shrink-0" />
              <div>
                <p className="text-sm font-medium text-destructive">Failed to load users</p>
                <p className="text-xs text-muted-foreground">{(error as any)?.message || "An unexpected error occurred"}</p>
              </div>
            </div>
            <Button size="sm" variant="outline" className="border-destructive/40 text-destructive shrink-0" onClick={() => refetch()}>
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />Retry
            </Button>
          </div>
        )}

        {/* ── User list ──────────────────────────────────────────────────── */}
        <Card>
          <CardContent className="p-0">
            {/* Loading skeleton */}
            {isLoading && (
              <div className="p-4 space-y-3" data-testid="section-loading">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="flex items-center gap-3">
                    <Skeleton className="h-9 w-9 rounded-full shrink-0" />
                    <div className="flex-1 space-y-1.5">
                      <Skeleton className="h-4 w-48" />
                      <Skeleton className="h-3 w-28" />
                    </div>
                    <Skeleton className="h-5 w-14 rounded-full" />
                  </div>
                ))}
              </div>
            )}

            {/* Table — desktop */}
            {!isLoading && !isError && (
              <>
                {/* Desktop table (hidden on small screens) */}
                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b bg-muted/40">
                        <th className="text-left p-3 font-medium text-xs text-muted-foreground">Email</th>
                        <th className="text-left p-3 font-medium text-xs text-muted-foreground hidden md:table-cell">Name</th>
                        <th className="text-left p-3 font-medium text-xs text-muted-foreground">Plan</th>
                        <th className="text-left p-3 font-medium text-xs text-muted-foreground hidden lg:table-cell">Status</th>
                        <th className="text-left p-3 font-medium text-xs text-muted-foreground">Date Joined</th>
                        <th className="text-right p-3 font-medium text-xs text-muted-foreground">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {users.map(user => (
                        <tr key={user.id} className="border-b last:border-0 hover:bg-muted/20 transition-colors" data-testid={`row-user-${user.id}`}>
                          <td className="p-3">
                            <p className="font-medium text-sm truncate max-w-[220px]" data-testid={`text-email-${user.id}`}>
                              {user.email ?? <span className="italic text-muted-foreground">No email</span>}
                            </p>
                            <button onClick={() => copyId(user.id)} className="flex items-center gap-1 mt-0.5 text-[10px] text-muted-foreground/50 hover:text-muted-foreground font-mono transition-colors" data-testid={`copy-id-${user.id}`} title="Copy ID">
                              {copiedId === user.id
                                ? <><CheckCheck className="h-2.5 w-2.5 text-green-500" /><span className="text-green-500">copied</span></>
                                : <><Copy className="h-2.5 w-2.5" />{user.id?.slice(0, 12) ?? "no-id"}…</>}
                            </button>
                          </td>
                          <td className="p-3 hidden md:table-cell text-sm text-muted-foreground">{user.firstName} {user.lastName}</td>
                          <td className="p-3">{planBadge(user.planDisplay || user.plan)}</td>
                          <td className="p-3 hidden lg:table-cell">
                            {user.isActive
                              ? <Badge variant="outline" className="text-green-600 border-green-300 gap-1 text-xs"><Check className="h-3 w-3" />Active</Badge>
                              : <Badge variant="outline" className="text-red-600 border-red-300 gap-1 text-xs"><X className="h-3 w-3" />Inactive</Badge>}
                          </td>
                          <td className="p-3 text-xs text-muted-foreground whitespace-nowrap" data-testid={`text-joined-${user.id}`}>{fmtDate(user.createdAt)}</td>
                          <td className="p-3 text-right">
                            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => { setSelectedUser(user); setEditRole(user.role || "USER"); setEditStatus(user.isActive ? "active" : "inactive"); }} data-testid={`button-edit-user-${user.id}`}>
                              <Settings className="h-4 w-4" />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile card list (shown on small screens only) */}
                <div className="sm:hidden divide-y">
                  {users.map(user => (
                    <div key={user.id} className="flex items-center gap-3 p-4 hover:bg-muted/10" data-testid={`card-user-${user.id}`}>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-sm truncate" data-testid={`text-email-mobile-${user.id}`}>
                          {user.email ?? <span className="italic text-muted-foreground">No email</span>}
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5" data-testid={`text-joined-mobile-${user.id}`}>
                          Joined {fmtDate(user.createdAt)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {planBadge(user.planDisplay || user.plan)}
                        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => { setSelectedUser(user); setEditRole(user.role || "USER"); setEditStatus(user.isActive ? "active" : "inactive"); }} data-testid={`button-edit-user-mobile-${user.id}`}>
                          <Settings className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>

                {users.length === 0 && (
                  <div className="py-14 text-center text-muted-foreground text-sm" data-testid="section-empty-users">
                    {debouncedSearch || planFilter !== "all" || statusFilter !== "all" ? "No users match your filters." : "No users found."}
                  </div>
                )}

                {/* Pagination */}
                <Pagination
                  page={page}
                  totalPages={totalPages}
                  totalUsers={totalUsers}
                  perPage={20}
                  count={users.length}
                  isLoading={isLoading}
                  onPage={setPage}
                />
              </>
            )}
          </CardContent>
        </Card>

        {/* ── Edit Dialog ────────────────────────────────────────────────── */}
        <Dialog open={!!selectedUser} onOpenChange={() => setSelectedUser(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Manage User</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs text-muted-foreground">Email</Label>
                  <p className="font-medium text-sm mt-0.5">{selectedUser?.email || "—"}</p>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Phone</Label>
                  <p className="font-medium text-sm font-mono mt-0.5">{selectedUser?.phone || <span className="text-amber-600 text-xs not-italic">Not set</span>}</p>
                </div>
              </div>

              <div>
                <Label className="text-xs text-muted-foreground">User ID</Label>
                <div className="flex items-center gap-2 mt-1">
                  <code className="text-xs bg-muted px-2 py-1 rounded font-mono flex-1 break-all" data-testid="text-user-id">{selectedUser?.id}</code>
                  <Button size="sm" variant="ghost" className="h-7 px-2 shrink-0" onClick={() => selectedUser && copyId(selectedUser.id)} data-testid="button-copy-user-id">
                    {copiedId === selectedUser?.id ? <CheckCheck className="h-3.5 w-3.5 text-green-500" /> : <Copy className="h-3.5 w-3.5" />}
                  </Button>
                </div>
              </div>

              <div>
                <Label className="text-xs text-muted-foreground">Current Plan</Label>
                <div className="flex items-center gap-2 mt-1">
                  {planBadge(selectedUser?.planDisplay || selectedUser?.plan)}
                  <span className="text-xs text-muted-foreground">{selectedUser?.hasActiveSubscription ? "Active subscription" : "No active subscription"}</span>
                </div>
              </div>

              <div className="rounded-lg border p-3 space-y-2 bg-muted/30">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Quick Plan Change</p>
                <div className="flex flex-wrap gap-2">
                  {["free", "basic", "pro"].map(p => (
                    <Button
                      key={p}
                      size="sm"
                      variant={(selectedUser?.planDisplay || selectedUser?.plan || "free").toLowerCase() === p ? "default" : "outline"}
                      disabled={upgradePlanMutation.isPending || (selectedUser?.planDisplay || selectedUser?.plan || "free").toLowerCase() === p}
                      onClick={() => selectedUser && upgradePlanMutation.mutate({ userId: selectedUser.id, plan: p })}
                      data-testid={`button-set-plan-${p}`}
                      className="capitalize"
                    >
                      {upgradePlanMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                      {p}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border p-3 space-y-2 bg-muted/30">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Admin Access</p>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {selectedUser?.isAdmin
                      ? <ShieldCheck className="h-4 w-4 text-violet-500" />
                      : <ShieldOff className="h-4 w-4 text-muted-foreground" />}
                    <span className="text-sm">
                      {selectedUser?.isAdmin ? "Admin" : "Not admin"}
                    </span>
                  </div>
                  {selectedUser?.isAdmin ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={setAdminMutation.isPending}
                      onClick={() => selectedUser && setAdminMutation.mutate({ userId: selectedUser.id, isAdmin: false })}
                      data-testid="button-revoke-admin"
                      className="border-red-300 text-red-600 hover:bg-red-50 dark:border-red-700 dark:text-red-400 dark:hover:bg-red-900/20 h-7 text-xs gap-1"
                    >
                      {setAdminMutation.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <ShieldOff className="h-3 w-3" />}
                      Revoke Admin
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={setAdminMutation.isPending}
                      onClick={() => selectedUser && setAdminMutation.mutate({ userId: selectedUser.id, isAdmin: true })}
                      data-testid="button-grant-admin"
                      className="border-violet-300 text-violet-600 hover:bg-violet-50 dark:border-violet-700 dark:text-violet-400 dark:hover:bg-violet-900/20 h-7 text-xs gap-1"
                    >
                      {setAdminMutation.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <ShieldCheck className="h-3 w-3" />}
                      Grant Admin
                    </Button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="edit-role" className="text-xs">Role</Label>
                  <Select value={editRole} onValueChange={setEditRole}>
                    <SelectTrigger id="edit-role" data-testid="select-edit-role"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="USER">User</SelectItem>
                      <SelectItem value="ADMIN">Admin</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-status" className="text-xs">Account Status</Label>
                  <Select value={editStatus} onValueChange={setEditStatus}>
                    <SelectTrigger id="edit-status" data-testid="select-edit-status"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active">Active</SelectItem>
                      <SelectItem value="inactive">Inactive</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="flex justify-between items-center gap-2 flex-wrap">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => { setViewPaymentsUser(selectedUser); setSelectedUser(null); }}
                  data-testid="button-view-payments"
                  className="gap-1.5"
                >
                  <History className="h-3.5 w-3.5" />
                  Payment History
                </Button>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setSelectedUser(null)} data-testid="button-cancel-edit">Cancel</Button>
                  <Button onClick={() => selectedUser && updateUserMutation.mutate({ userId: selectedUser.id, data: { isActive: editStatus === "active", role: editRole } })} disabled={updateUserMutation.isPending} data-testid="button-save-user">
                    {updateUserMutation.isPending ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Saving…</> : "Save Changes"}
                  </Button>
                </div>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* ── Payment History Dialog ──────────────────────────────────── */}
        <Dialog open={!!viewPaymentsUser} onOpenChange={() => setViewPaymentsUser(null)}>
          <DialogContent className="max-w-2xl max-h-[80vh] flex flex-col">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CreditCard className="h-5 w-5" />
                Payment History
              </DialogTitle>
              {viewPaymentsUser && (
                <p className="text-sm text-muted-foreground">
                  {viewPaymentsUser.email || viewPaymentsUser.id} · {planBadge(viewPaymentsUser.planDisplay || viewPaymentsUser.plan)}
                </p>
              )}
            </DialogHeader>
            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {userPaymentsLoading ? (
                <div className="space-y-2 py-2">
                  {[1,2,3].map(i => <Skeleton key={i} className="h-16 w-full rounded-lg" />)}
                </div>
              ) : !userPayments || userPayments.length === 0 ? (
                <div className="py-12 text-center text-muted-foreground" data-testid="section-no-payments">
                  <CreditCard className="h-10 w-10 mx-auto mb-3 opacity-30" />
                  <p className="text-sm">No payments found for this user.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {userPayments.map((p: any) => {
                    const isCompleted = p.status === "completed" || p.status === "success";
                    const isPending = p.status === "pending";
                    return (
                      <div
                        key={p.id}
                        className="flex items-start justify-between gap-3 p-3 rounded-lg border bg-card hover:bg-muted/30 transition-colors"
                        data-testid={`row-payment-${p.id}`}
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <div className={`mt-0.5 h-7 w-7 shrink-0 rounded-full flex items-center justify-center ${
                            isCompleted ? "bg-green-100 dark:bg-green-900/40" :
                            isPending ? "bg-amber-100 dark:bg-amber-900/40" :
                            "bg-red-100 dark:bg-red-900/40"
                          }`}>
                            {isCompleted ? <CheckCircle className="h-4 w-4 text-green-600 dark:text-green-400" /> :
                             isPending ? <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400" /> :
                             <XCircle className="h-4 w-4 text-red-600 dark:text-red-400" />}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-sm">KES {(p.amount ?? 0).toLocaleString()}</span>
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 capitalize">{p.method || "—"}</Badge>
                              {p.planId && (
                                <Badge className={`text-[10px] px-1.5 py-0 h-4 capitalize ${p.planId === "pro" ? "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400" : "bg-primary/10 text-primary dark:bg-blue-900/30 dark:text-blue-400"}`}>
                                  {p.planId}
                                </Badge>
                              )}
                              {p.verificationStatus && (
                                <Badge className={`text-[10px] px-1.5 py-0 h-4 capitalize ${
                                  p.verificationStatus === "verified" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400" :
                                  p.verificationStatus === "suspicious" || p.verificationStatus === "mismatch" ? "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400" :
                                  p.verificationStatus === "api_unavailable" ? "bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-400" :
                                  "bg-muted text-muted-foreground"
                                }`}>
                                  {p.verificationStatus === "api_unavailable" ? "unverifiable" : p.verificationStatus}
                                </Badge>
                              )}
                            </div>
                            {p.transactionRef && (
                              <p className="text-[10px] font-mono text-muted-foreground mt-0.5 truncate" data-testid={`text-ref-${p.id}`}>
                                Ref: {p.transactionRef}
                              </p>
                            )}
                            {(p.verificationStatus === "suspicious" || p.verificationStatus === "mismatch") && p.verificationNote && (
                              <p className="text-[10px] text-red-600 dark:text-red-400 mt-0.5 truncate" data-testid={`text-verify-note-${p.id}`}>
                                ⚠ {p.verificationNote}
                              </p>
                            )}
                            <p className="text-[10px] text-muted-foreground mt-0.5">
                              {p.createdAt ? new Date(p.createdAt).toLocaleString("en-KE", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—"}
                            </p>
                          </div>
                        </div>
                        <Badge
                          className={`shrink-0 text-[10px] capitalize ${
                            isCompleted ? "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400" :
                            isPending ? "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400" :
                            "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400"
                          }`}
                          data-testid={`badge-status-${p.id}`}
                        >
                          {p.status}
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="pt-3 border-t flex justify-between items-center">
              <p className="text-xs text-muted-foreground">
                {userPayments ? `${userPayments.length} payment${userPayments.length !== 1 ? "s" : ""} · KES ${userPayments.filter((p: any) => p.status === "completed" || p.status === "success").reduce((s: number, p: any) => s + (p.amount || 0), 0).toLocaleString()} total paid` : ""}
              </p>
              <Button variant="outline" onClick={() => setViewPaymentsUser(null)} data-testid="button-close-payments">Close</Button>
            </div>
          </DialogContent>
        </Dialog>

      </div>
    </AdminLayout>
  );
}
