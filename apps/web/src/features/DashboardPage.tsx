import { useState } from "react";
import { ArrowRight, CircleDollarSign, Clock3, RefreshCw, ShieldAlert, WalletCards } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button, Card, CardContent } from "@/components/ui";
import {
  EmptyMessage,
  ErrorPanel,
  LoadingPanel,
  MetricCard,
  money,
  PageHeading,
  SectionCard,
  StatusBadge,
  useApiResource,
} from "./shared";

interface DashboardData {
  portfolioScenarioContext: {
    totalRetailersInScenario: number;
    overdueRetailersInScenario: number;
    portfolioOverdueAmountPaise: number;
    trackedCoreAccountsCount: number;
    note: string;
  };
  metrics: {
    totalRecordedOutstandingPaise: number;
    totalOverduePaise: number;
    verifiedRecoverablePaise: number;
    disputedAmountPaise: number;
    unallocatedPaymentsPaise: number;
    collectionsReceivedRealPaise: number;
    collectionsReceivedSyntheticPaise: number;
    upcomingPromisesCount: number;
    brokenPromisesCount: number;
    pendingApprovals: number;
    highPriorityCount: number;
    relationshipSensitiveCount: number;
  };
  todaysBriefing: {
    generatedAtIST: string;
    portfolioContextNote: string;
    prioritisedActions: Array<{
      priority: number;
      retailerId: string;
      retailerName: string;
      amountPaise: number;
      action: string;
      why: string;
    }>;
  };
  ageingDistribution: Array<{ bucket: string; label: string; amountPaise: number; count: number }>;
  collectionTrends: Array<{ month: string; collectedPaise: number; isSynthetic: boolean }>;
  highPriorityAccounts: Array<{
    id: string;
    code: string;
    name: string;
    truth: { verifiedRecoverablePaise: number; maxDaysPastDue: number };
    twin: { collectionPriority: number; paymentReliability: number };
  }>;
  promises: Array<{ id: string; retailer: { name: string }; amountPaise: number; status: string; promisedDate: string | null }>;
}

export function DashboardPage({ onNavigate }: { onNavigate: (page: string) => void }) {
  const resource = useApiResource<DashboardData>("/api/dashboard");
  const [runningDaily, setRunningDaily] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const runDaily = async () => {
    setRunningDaily(true);
    setActionMessage(null);
    try {
      const result = await (await import("@/lib/api")).apiFetch<{ message?: string; brokenDetected?: number }>(
        "/api/jobs/run-daily",
        { method: "POST", body: JSON.stringify({}) }
      );
      setActionMessage(result.message ?? `Daily review completed${result.brokenDetected ? `; ${result.brokenDetected} promise(s) flagged` : ""}.`);
      await resource.reload();
    } catch (error) {
      setActionMessage(error instanceof Error ? error.message : "The daily review could not run.");
    } finally {
      setRunningDaily(false);
    }
  };

  return (
    <>
      <PageHeading
        eyebrow="Command centre"
        title="Good morning, Gurpreet"
        description="A live view of your tracked receivables, payment commitments, and relationship guardrails."
        action={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void resource.reload()} disabled={resource.loading}>
              <RefreshCw className={`h-4 w-4 ${resource.loading ? "animate-spin" : ""}`} />Refresh
            </Button>
            <Button onClick={() => void runDaily()} disabled={runningDaily}>
              <Clock3 className="h-4 w-4" />{runningDaily ? "Reviewing…" : "Run daily review"}
            </Button>
          </div>
        }
      />
      {actionMessage && <div role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{actionMessage}</div>}
      {resource.error && <div className="mb-4"><ErrorPanel message={resource.error} onRetry={() => void resource.reload()} /></div>}
      {resource.loading && !resource.data ? <LoadingPanel /> : resource.data ? (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard label="Recorded outstanding" value={money(resource.data.metrics.totalRecordedOutstandingPaise)} note={`${resource.data.portfolioScenarioContext.trackedCoreAccountsCount} tracked accounts`} tone="slate" />
            <MetricCard label="Verified recoverable" value={money(resource.data.metrics.verifiedRecoverablePaise)} note={`${money(resource.data.metrics.totalOverduePaise)} overdue`} tone="emerald" />
            <MetricCard label="Needs reconciliation" value={money(resource.data.metrics.disputedAmountPaise + resource.data.metrics.unallocatedPaymentsPaise)} note={`${money(resource.data.metrics.disputedAmountPaise)} disputed · ${money(resource.data.metrics.unallocatedPaymentsPaise)} unallocated`} tone="amber" />
            <MetricCard label="Pending approvals" value={String(resource.data.metrics.pendingApprovals)} note={`${resource.data.metrics.upcomingPromisesCount} active payment promise(s)`} tone="red" />
          </div>

          <div className="mb-5 grid gap-4 xl:grid-cols-[1.35fr_1fr]">
            <SectionCard title="Verified collections" description="Actual verified payments recorded in the ledger; synthetic history is excluded." action={<span className="text-xs text-slate-400">Last 6 months · INR</span>}>
              {resource.data.collectionTrends.some((month) => month.collectedPaise > 0) ? (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={resource.data.collectionTrends} margin={{ top: 12, right: 8, left: 0, bottom: 0 }}>
                      <defs><linearGradient id="collectionFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#10b981" stopOpacity={0.22} /><stop offset="95%" stopColor="#10b981" stopOpacity={0.01} /></linearGradient></defs>
                      <CartesianGrid stroke="#e9eef3" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: "#64748b", fontSize: 12 }} />
                      <YAxis axisLine={false} tickLine={false} tick={{ fill: "#94a3b8", fontSize: 11 }} tickFormatter={(value: number) => `₹${Math.round(value / 100000) / 10}L`} width={48} />
                      <Tooltip formatter={(value) => money(Number(value))} contentStyle={{ borderRadius: 12, borderColor: "#e2e8f0", fontSize: 12 }} />
                      <Area type="monotone" dataKey="collectedPaise" stroke="#059669" strokeWidth={2.5} fill="url(#collectionFill)" activeDot={{ r: 5 }} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : <EmptyMessage title="No verified collections in this period" description="Verified payments will appear here once they are recorded in Financial Truth." />}
            </SectionCard>

            <SectionCard title="Overdue ageing" description="Outstanding by maximum days past due.">
              {resource.data.ageingDistribution.some((bucket) => bucket.amountPaise > 0) ? (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={resource.data.ageingDistribution} margin={{ top: 10, right: 4, left: -15, bottom: 0 }}>
                      <CartesianGrid stroke="#e9eef3" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: "#64748b", fontSize: 10 }} />
                      <YAxis axisLine={false} tickLine={false} tick={{ fill: "#94a3b8", fontSize: 11 }} tickFormatter={(value: number) => `₹${Math.round(value / 100000) / 10}L`} width={48} />
                      <Tooltip formatter={(value) => money(Number(value))} contentStyle={{ borderRadius: 12, borderColor: "#e2e8f0", fontSize: 12 }} />
                      <Bar dataKey="amountPaise" fill="#0f766e" radius={[6, 6, 0, 0]} maxBarSize={44} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : <EmptyMessage title="No overdue balances" description="Ageing buckets will populate from the current invoice ledger." />}
            </SectionCard>
          </div>

          <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
            <SectionCard
              title="Today's priorities"
              description={resource.data.todaysBriefing.portfolioContextNote}
              action={<Button variant="ghost" size="sm" onClick={() => onNavigate("eve")}><span>Ask Eve</span><ArrowRight className="h-3.5 w-3.5" /></Button>}
            >
              <div className="space-y-3">
                {resource.data.todaysBriefing.prioritisedActions.slice(0, 5).map((action) => (
                  <button key={action.retailerId} onClick={() => onNavigate("retailers")} className="flex w-full items-start gap-3 rounded-xl border border-slate-100 p-3 text-left transition hover:border-emerald-200 hover:bg-emerald-50/40">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-xs font-bold text-emerald-800">{action.priority}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-semibold text-slate-800">{action.retailerName}</span><span className="text-xs font-semibold text-slate-500">{money(action.amountPaise)}</span></span>
                      <span className="mt-1 block text-xs text-slate-600">{action.action}</span>
                      <span className="mt-1 block text-[11px] leading-5 text-slate-400">{action.why}</span>
                    </span>
                  </button>
                ))}
              </div>
            </SectionCard>

            <div className="space-y-4">
              <Card className="border-emerald-900 bg-slate-950 text-white">
                <CardContent className="p-5">
                  <div className="flex items-center gap-2 text-emerald-300"><CircleDollarSign className="h-4 w-4" /><p className="text-xs font-semibold uppercase tracking-widest">Collection health</p></div>
                  <p className="mt-4 text-3xl font-bold tabular-nums">{resource.data.metrics.highPriorityCount}</p>
                  <p className="mt-1 text-sm text-slate-300">high priority accounts</p>
                  <div className="mt-5 grid grid-cols-2 gap-3 border-t border-white/10 pt-4">
                    <div><p className="text-xs text-slate-400">Broken promises</p><p className="mt-1 text-lg font-semibold">{resource.data.metrics.brokenPromisesCount}</p></div>
                    <div><p className="text-xs text-slate-400">Sensitive accounts</p><p className="mt-1 text-lg font-semibold">{resource.data.metrics.relationshipSensitiveCount}</p></div>
                  </div>
                  <Button variant="outline" className="mt-5 w-full border-white/20 bg-white/5 text-white hover:bg-white/10" onClick={() => onNavigate("twin")}><ShieldAlert className="h-4 w-4" />Review relationship guardrails</Button>
                </CardContent>
              </Card>
              <SectionCard title="Payment commitments" description="Upcoming promises from the live tracker." action={<Button variant="ghost" size="sm" onClick={() => onNavigate("promises")}>Open tracker<ArrowRight className="h-3.5 w-3.5" /></Button>}>
                {resource.data.promises.filter((promise) => promise.status === "PENDING").length ? (
                  <div className="space-y-3">
                    {resource.data.promises.filter((promise) => promise.status === "PENDING").slice(0, 4).map((promise) => (
                      <div key={promise.id} className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3 last:border-0 last:pb-0">
                        <div className="min-w-0"><p className="truncate text-sm font-medium text-slate-800">{promise.retailer.name}</p><p className="mt-1 text-xs text-slate-400">{promise.promisedDate ? new Date(promise.promisedDate).toLocaleDateString("en-IN") : "Date needs clarification"}</p></div>
                        <div className="text-right"><p className="text-sm font-semibold text-slate-800">{money(promise.amountPaise)}</p><StatusBadge value={promise.status} /></div>
                      </div>
                    ))}
                  </div>
                ) : <EmptyMessage title="No pending promises" description="New retailer and salesman commitments will appear here." />}
              </SectionCard>
            </div>
          </div>
          <div className="mt-5 flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-500">
            <WalletCards className="h-4 w-4 shrink-0 text-slate-400" />
            <span>{resource.data.portfolioScenarioContext.note}</span>
          </div>
        </>
      ) : null}
    </>
  );
}
