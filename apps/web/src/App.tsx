import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity, AlertTriangle, ArrowLeftRight, Bot, BriefcaseBusiness, ChartNoAxesCombined,
  CheckCheck, ChevronDown, CircleDollarSign, ClipboardCheck, FileClock, Handshake,
  LayoutDashboard, Menu, MessageCircle, Network, PanelLeftClose, Settings2, Shield,
  Store, WalletCards, X,
} from "lucide-react";
import { apiFetch, setAuthSession } from "@/lib/api";
import { Button, Card, CardContent } from "@/components/ui";
import { useFeedback } from "@/components/FeedbackProvider";
import { DashboardPage } from "@/features/DashboardPage";
import { RetailersPage } from "@/features/RetailersPage";
import {
  AgentPage, AnalyticsPage, ApprovalsPage, AuditPage, DigitalTwinPage, MissionsPage,
  PortalPage, PromisesPage, SalesmanPage, SettingsPage, SimulatorPage, StrategyPage,
  TruthEnginePage,
} from "@/features/OperationalPages";

type DemoUser = { id: string; email: string; name: string; role: string; retailerId: string | null };
type Session = { user: DemoUser; organisation: { name: string } | null };

const navigation = [
  { group: "WORKSPACE", items: [
    { id: "dashboard", label: "Command centre", icon: LayoutDashboard },
    { id: "retailers", label: "Retailers", icon: Store },
    { id: "agent", label: "Eve assistant", icon: Bot },
  ] },
  { group: "COLLECTIONS", items: [
    { id: "truth", label: "Financial truth", icon: CircleDollarSign },
    { id: "twin", label: "Relationship twin", icon: Network },
    { id: "missions", label: "Cash flow mission", icon: WalletCards },
    { id: "strategy", label: "Strategy simulator", icon: ArrowLeftRight },
    { id: "promises", label: "Payment promises", icon: Handshake },
    { id: "approvals", label: "Approval centre", icon: ClipboardCheck },
    { id: "salesman", label: "Salesman copilot", icon: BriefcaseBusiness },
    { id: "simulator", label: "WhatsApp simulator", icon: MessageCircle },
    { id: "portal", label: "Retailer portal", icon: Store },
  ] },
  { group: "INSIGHTS & CONTROL", items: [
    { id: "analytics", label: "Analytics & reports", icon: ChartNoAxesCombined },
    { id: "audit", label: "Audit & activity", icon: FileClock },
    { id: "settings", label: "Settings", icon: Settings2 },
  ] },
];

const titles: Record<string, string> = Object.fromEntries(navigation.flatMap((group) => group.items.map((item) => [item.id, item.label])));

export function App() {
  const { toast } = useFeedback();
  const [session, setSession] = useState<Session | null>(null);
  const [users, setUsers] = useState<DemoUser[]>([]);
  const [page, setPage] = useState(() => location.hash.slice(1) || (location.pathname === "/portal" || new URLSearchParams(location.search).has("token") ? "portal" : "dashboard"));
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const loadSession = useCallback(async () => {
    setLoading(true);
    try {
      const result = await apiFetch<Session>("/api/auth/session");
      setSession(result);
      const list = await apiFetch<{ users: DemoUser[] }>("/api/auth/demo-users").catch(() => ({ users: [] }));
      setUsers(list.users);
    } catch {
      setSession(null);
      const list = await apiFetch<{ users: DemoUser[] }>("/api/auth/demo-users").catch(() => ({ users: [] }));
      setUsers(list.users);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadSession(); }, [loadSession]);
  useEffect(() => {
    const onHashChange = () => setPage(location.hash.slice(1) || "dashboard");
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const navigate = useCallback((id: string) => {
    if (!titles[id]) return;
    location.hash = id;
    setPage(id);
    setMenuOpen(false);
  }, []);

  const signInAs = async (user: DemoUser) => {
    setSwitching(true);
    try {
      const result = await apiFetch<{ token: string; user: DemoUser }>("/api/auth/demo-switch", {
        method: "POST", body: JSON.stringify({ userId: user.id }),
      });
      setAuthSession(result.token, result.user.id);
      await loadSession();
      toast({ title: "Workspace ready", description: `Signed in as ${result.user.name}.`, variant: "success" });
    } catch (error) {
      toast({ title: "Could not switch user", description: error instanceof Error ? error.message : "Try again.", variant: "error" });
    } finally { setSwitching(false); }
  };

  const signOut = () => {
    setAuthSession(null, null);
    setSession(null);
  };

  const content = useMemo(() => {
    switch (page) {
      case "retailers": return <RetailersPage />;
      case "agent": return <AgentPage />;
      case "truth": return <TruthEnginePage />;
      case "twin": return <DigitalTwinPage />;
      case "missions": return <MissionsPage />;
      case "strategy": return <StrategyPage />;
      case "promises": return <PromisesPage />;
      case "approvals": return <ApprovalsPage />;
      case "salesman": return <SalesmanPage />;
      case "simulator": return <SimulatorPage />;
      case "portal": return <PortalPage />;
      case "analytics": return <AnalyticsPage />;
      case "audit": return <AuditPage />;
      case "settings": return <SettingsPage />;
      default: return <DashboardPage onNavigate={navigate} />;
    }
  }, [navigate, page]);

  if (loading) return <div className="app-loading"><div className="loading-mark"><Activity className="h-5 w-5" /></div><p>Loading CollectWise…</p></div>;
  if (!session) return <SignIn users={users} switching={switching} onSignIn={signInAs} />;

  return (
    <div className="app-shell">
      {menuOpen && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMenuOpen(false)} />}
      <aside className={`sidebar ${menuOpen ? "sidebar-open" : ""}`}>
        <div className="brand-row">
          <div className="brand-mark"><Shield className="h-5 w-5" /></div>
          <div><p className="brand-name">CollectWise</p><p className="brand-subtitle">AI RECEIVABLES</p></div>
          <button className="mobile-close" aria-label="Close navigation" onClick={() => setMenuOpen(false)}><X className="h-4 w-4" /></button>
        </div>
        <div className="org-chip"><div className="org-avatar">{(session.organisation?.name ?? "C").slice(0, 1)}</div><div className="min-w-0"><p className="truncate text-xs font-semibold text-slate-800">{session.organisation?.name ?? "CollectWise workspace"}</p><p className="mt-0.5 text-[10px] uppercase tracking-wide text-slate-400">India · Asia/Kolkata</p></div><ChevronDown className="ml-auto h-3.5 w-3.5 text-slate-400" /></div>
        <nav className="sidebar-nav" aria-label="Main navigation">
          {navigation.map((group) => <div className="nav-group" key={group.group}><p className="nav-group-label">{group.group}</p>{group.items.map((item) => { const Icon = item.icon; return <button key={item.id} onClick={() => navigate(item.id)} className={`nav-item ${page === item.id ? "nav-item-active" : ""}`}><Icon className="h-[17px] w-[17px]" /><span>{item.label}</span>{item.id === "approvals" && <span className="nav-dot" />}</button>; })}</div>)}
        </nav>
        <div className="sidebar-footer"><div className="connected-indicator"><span /> Local API connection</div><p>CollectWise AI · Hackathon build</p></div>
      </aside>
      <main className="main-shell">
        <header className="topbar">
          <button className="menu-trigger" aria-label="Open navigation" onClick={() => setMenuOpen(true)}><Menu className="h-5 w-5" /></button>
          <div className="breadcrumb"><span>Workspace</span><span className="breadcrumb-sep">/</span><strong>{titles[page] ?? "Command centre"}</strong></div>
          <div className="topbar-actions"><div className="topbar-date"><span className="live-dot" /> Live workspace</div><div className="user-menu"><div className="user-avatar">{session.user.name.slice(0, 1)}</div><div className="user-info"><p>{session.user.name}</p><span>{session.user.role.replace(/_/g, " ")}</span></div><select aria-label="Switch demo user" value={session.user.id} disabled={switching} onChange={(event) => { const user = users.find((entry) => entry.id === event.target.value); if (user) void signInAs(user); }}><option value={session.user.id}>{session.user.name}</option>{users.filter((user) => user.id !== session.user.id).map((user) => <option key={user.id} value={user.id}>{user.name} · {user.role}</option>)}</select><button className="signout-button" onClick={signOut} title="Sign out"><PanelLeftClose className="h-4 w-4" /></button></div></div>
        </header>
        <div className="page-content">{content}</div>
      </main>
    </div>
  );
}

function SignIn({ users, switching, onSignIn }: { users: DemoUser[]; switching: boolean; onSignIn: (user: DemoUser) => void }) {
  return <div className="signin-shell"><div className="signin-aside"><div className="brand-row"><div className="brand-mark"><Shield className="h-5 w-5" /></div><div><p className="brand-name text-white">CollectWise</p><p className="brand-subtitle text-emerald-200/70">AI RECEIVABLES</p></div></div><div className="signin-pitch"><p className="kicker text-emerald-300">THE POLITE COLLECTOR</p><h1>Receivables clarity.<br /><em>Relationships intact.</em></h1><p>One workspace for account truth, thoughtful collections and every approval in between.</p></div><div className="signin-aside-foot">Built for India's growing businesses <span>·</span> Asia/Kolkata</div></div><div className="signin-main"><Card className="signin-card"><CardContent className="p-7 sm:p-9"><div className="mb-7"><div className="signin-icon"><Shield className="h-5 w-5" /></div><h2 className="mt-5 text-2xl font-bold tracking-tight text-slate-950">Welcome to CollectWise</h2><p className="mt-2 text-sm leading-6 text-slate-500">Choose a seeded workspace identity to continue. API access is required.</p></div><div className="space-y-2">{users.length ? users.map((user) => <button key={user.id} className="signin-user" disabled={switching} onClick={() => onSignIn(user)}><div className="user-avatar">{user.name.slice(0, 1)}</div><div className="min-w-0 flex-1 text-left"><p className="truncate text-sm font-semibold text-slate-800">{user.name}</p><p className="mt-0.5 text-xs text-slate-500">{user.email} · {user.role}</p></div><span className="signin-arrow">→</span></button>) : <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900"><AlertTriangle className="mr-2 inline h-4 w-4" />The API is unavailable or demo users are not seeded yet. Start the backend and initialize a fresh database if this is a new checkout.</div>}</div><p className="mt-6 text-center text-xs leading-5 text-slate-400">Demo identities use the existing local authentication API. No credentials are shown here.</p></CardContent></Card></div></div>;
}
