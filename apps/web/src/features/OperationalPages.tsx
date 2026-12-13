import { type FormEvent, useEffect, useState } from "react";
import {
  Activity, ArrowDownToLine, Check, CheckCircle2, ChevronRight, Download, LoaderCircle,
  MessageCircle, RefreshCw, Send, ShieldAlert, Sparkles, X,
} from "lucide-react";
import { apiFetch, getAuthHeaders } from "@/lib/api";
import { Button, Card, CardContent, Input, Select, Textarea } from "@/components/ui";
import { useFeedback } from "@/components/FeedbackProvider";
import {
  dateLabel, EmptyMessage, ErrorPanel, listValue, LoadingPanel, MetricCard, money,
  numberValue, PageHeading, recordValue, SectionCard, StatusBadge, stringValue,
  useApiResource,
} from "./shared";

type AnyRecord = Record<string, unknown>;
const obj = recordValue;
const arr = listValue<AnyRecord>;
const str = (v: unknown, fallback = "—") => stringValue(v, fallback);
const when = (v: unknown) => dateLabel(typeof v === "string" || v instanceof Date ? v : null, false);
const post = <T,>(path: string, body: unknown, method = "POST") => apiFetch<T>(path, { method, body: JSON.stringify(body) });

function Screen({
  eyebrow, title, description, children, action,
}: { eyebrow: string; title: string; description: string; children: React.ReactNode; action?: React.ReactNode }) {
  return <><PageHeading eyebrow={eyebrow} title={title} description={description} action={action} />{children}</>;
}

function ActionError({ error, retry }: { error: string | null; retry?: () => void }) {
  return error ? <div className="mb-4"><ErrorPanel message={error} onRetry={retry} /></div> : null;
}

export function AgentPage() {
  const { toast } = useFeedback();
  const runs = useApiResource<{ runs: AnyRecord[] }>("/api/agent/runs");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<Array<{ role: "user" | "assistant"; text: string; meta?: string }>>([]);
  const [session, setSession] = useState<{ sessionId?: string; streamIndex?: number } | null>(null);
  const [requests, setRequests] = useState<AnyRecord[]>([]);

  const send = async (event?: FormEvent, response?: AnyRecord) => {
    event?.preventDefault();
    const text = query.trim();
    if ((!text && !response) || busy) return;
    setBusy(true); setError(null);
    if (text) setMessages((prev) => [...prev, { role: "user", text }]);
    try {
      const result = await post<AnyRecord>("/api/agent/chat", {
        query: text,
        ...(session?.sessionId ? { sessionId: session.sessionId, streamIndex: session.streamIndex } : {}),
        ...(response ? { inputResponses: [response] } : {}),
      });
      const resultText = str(result.reply, "Eve returned without a text response.");
      setMessages((prev) => [...prev, { role: "assistant", text: resultText, meta: `${str(result.runtimeMode)} · ${str(result.status, "completed")}` }]);
      setSession({ sessionId: str(result.sessionId, "") || undefined, streamIndex: numberValue(result.streamIndex) });
      setRequests(arr(result.inputRequests));
      setQuery("");
      await runs.reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Eve request failed.");
      toast({ title: "Assistant request failed", description: reason instanceof Error ? reason.message : undefined, variant: "error" });
    } finally { setBusy(false); }
  };

  const submitResponse = (request: AnyRecord, optionId: string) => {
    void send(undefined, { interactionId: request.interactionId, optionId });
  };
  const events = (value: unknown) => {
    const parsed = typeof value === "string" ? (() => { try { return JSON.parse(value); } catch { return []; } })() : value;
    return arr(parsed);
  };

  return <Screen eyebrow="EVE AI COLLECTION ASSISTANT" title="Collection workspace" description="Ask Eve to review the live ledger, explain account risks and prepare policy-aware next steps. Decisions and external messages remain behind existing approval controls." action={<Button variant="outline" onClick={() => { setMessages([]); setRequests([]); setSession(null); }}><RefreshCw className="h-4 w-4" />New session</Button>}>
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(300px,.75fr)]">
      <SectionCard title="Assistant conversation" description="Messages are sent through the Eve session API; local fallback is identified by the server." className="min-h-[530px]">
        <ActionError error={error} />
        <div className="mb-5 flex min-h-[280px] flex-col gap-3">
          {!messages.length && <div className="my-auto rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-6 py-10 text-center"><div className="mx-auto grid h-10 w-10 place-items-center rounded-xl bg-emerald-50 text-emerald-700"><Sparkles className="h-5 w-5" /></div><p className="mt-3 text-sm font-semibold text-slate-800">Start with a question about your accounts</p><p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-slate-500">Try “Who should I contact today?” or ask Eve to explain a retailer's verified balance and guardrails.</p></div>}
          {messages.map((message, index) => <div key={`${index}-${message.role}`} className={`max-w-[92%] rounded-2xl px-4 py-3 ${message.role === "user" ? "ml-auto bg-emerald-800 text-white" : "border border-slate-200 bg-slate-50 text-slate-800"}`}><p className="whitespace-pre-wrap text-sm leading-6">{message.text}</p>{message.meta && <p className={`mt-2 text-[10px] ${message.role === "user" ? "text-emerald-100" : "text-slate-400"}`}>{message.meta}</p>}</div>)}
          {busy && <div className="flex items-center gap-2 self-start rounded-full bg-slate-100 px-3 py-2 text-xs text-slate-500"><LoaderCircle className="h-3.5 w-3.5 animate-spin" />Eve is working…</div>}
        </div>
        {requests.length > 0 && <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4"><p className="text-xs font-semibold text-amber-900">Eve needs your input</p>{requests.map((request, index) => <div key={str(request.interactionId, String(index))} className="mt-3"><p className="text-xs text-amber-800">{str(request.prompt, "Choose an option to continue this Eve session.")}</p><div className="mt-2 flex flex-wrap gap-2">{arr(request.options).map((option, optionIndex) => <Button key={str(option.id, String(optionIndex))} size="sm" variant="outline" onClick={() => submitResponse(request, str(option.id, ""))}>{str(option.label ?? option.id)}</Button>)}</div></div>)}</div>}
        <form className="flex gap-2" onSubmit={(event) => void send(event)}><Textarea rows={2} className="min-h-[48px] resize-none" placeholder="Ask about collections, account truth or a safe next step…" value={query} onChange={(event) => setQuery(event.target.value)} disabled={busy} /><Button type="submit" disabled={busy || !query.trim()} aria-label="Send message"><Send className="h-4 w-4" /></Button></form>
      </SectionCard>
      <SectionCard title="Recent Eve runs" description="Latest assistant turns recorded by the backend." action={<Button size="sm" variant="ghost" onClick={() => void runs.reload()}><RefreshCw className="h-3.5 w-3.5" /></Button>}>
        <ActionError error={runs.error} retry={() => void runs.reload()} />
        {runs.loading ? <LoadingPanel /> : !runs.data?.runs.length ? <EmptyMessage title="No runs yet" description="Start a conversation to see the recorded Eve session and tool trace here." /> : <div className="space-y-2">{runs.data.runs.slice(0, 12).map((run, index) => <div key={str(run.id, String(index))} className="rounded-lg border border-slate-100 p-3"><div className="flex items-center justify-between gap-2"><StatusBadge value={str(run.status)} /><span className="text-[10px] text-slate-400">{when(run.createdAt)}</span></div><p className="mt-2 line-clamp-2 text-xs font-medium text-slate-700">{str(run.userQuery)}</p><p className="mt-1 text-[10px] text-slate-400">{str(run.runtimeMode)} · {numberValue(run.durationMs)} ms</p>{events(run.toolsCalled).length > 0 && <p className="mt-1 text-[10px] text-slate-500">{events(run.toolsCalled).length} tool events recorded</p>}</div>)}</div>}
      </SectionCard>
    </div>
  </Screen>;
}

export function ApprovalsPage() {
  const { toast, confirm } = useFeedback();
  const resource = useApiResource<{ approvals: AnyRecord[] }>("/api/approvals");
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState("");
  const decide = (approval: AnyRecord, decision: "APPROVE" | "REJECT") => confirm({
    title: decision === "APPROVE" ? "Approve this action?" : "Reject this action?",
    description: decision === "APPROVE" ? "This approval is bound to the current ledger version. The action will execute through the existing approval workflow." : "This will record a rejection and preserve it in the audit history.",
    confirmLabel: decision === "APPROVE" ? "Approve action" : "Reject action",
    danger: decision === "REJECT",
    onConfirm: async () => {
      setBusyId(str(approval.id)); setError(null);
      try {
        await post(`/api/approvals/${encodeURIComponent(str(approval.id))}/decide`, { decision, executeImmediately: true });
        toast({ title: decision === "APPROVE" ? "Action approved" : "Action rejected", variant: "success" });
        await resource.reload();
      } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update approval."); }
      finally { setBusyId(""); }
    },
  });
  const all = resource.data?.approvals ?? [];
  const pending = all.filter((item) => item.status === "PENDING");
  return <Screen eyebrow="HUMAN APPROVAL CENTRE" title="Review before action" description="Review proposed content, current ledger binding and relationship rules before deciding. Material edits require a fresh approval." action={<Button variant="outline" onClick={() => void resource.reload()}><RefreshCw className="h-4 w-4" />Refresh</Button>}>
    <ActionError error={error ?? resource.error} retry={() => void resource.reload()} />
    <div className="mb-5 grid gap-4 sm:grid-cols-3"><MetricCard label="Awaiting review" value={String(pending.length)} tone="amber" /><MetricCard label="Approved or executed" value={String(all.filter((x) => ["APPROVED", "EXECUTED"].includes(str(x.status))).length)} tone="emerald" /><MetricCard label="Invalidated" value={String(all.filter((x) => x.status === "INVALIDATED").length)} tone="red" /></div>
    <SectionCard title="Approval queue" description="Pending items are shown first; the full decision history follows.">
      {resource.loading ? <LoadingPanel /> : !all.length ? <EmptyMessage title="Nothing in the approval queue" description="Approval requests created by Eve, the simulator, missions and reminder workflows will appear here." /> : <div className="space-y-3">{[...pending, ...all.filter((item) => item.status !== "PENDING")].map((approval) => <article key={str(approval.id)} className="rounded-xl border border-slate-200 p-4 sm:p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold text-slate-900">{str(obj(approval.retailer).name, "Account action")}</h3><StatusBadge value={str(approval.status)} /><StatusBadge value={str(approval.actionType)} /></div><p className="mt-1 text-xs text-slate-500">{str(approval.rationale, "No rationale provided.")}</p></div><div className="text-right"><p className="text-sm font-bold tabular-nums text-slate-900">{money(numberValue(approval.amountPaise))}</p><p className="mt-1 text-[10px] text-slate-400">{when(approval.createdAt)}</p></div></div><div className="mt-3 rounded-lg bg-slate-50 p-3"><p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Proposed content</p><p className="whitespace-pre-wrap text-xs leading-5 text-slate-700">{str(approval.proposedContent)}</p></div><div className="mt-3 flex flex-wrap items-center justify-between gap-3"><p className="text-[10px] text-slate-400">Ledger version {str(approval.ledgerVersion)} · {str(approval.tone)} · {str(approval.language)}</p>{approval.status === "PENDING" && <div className="flex gap-2"><Button size="sm" variant="outline" disabled={busyId === approval.id} onClick={() => decide(approval, "REJECT")}><X className="h-3.5 w-3.5" />Reject</Button><Button size="sm" disabled={busyId === approval.id} onClick={() => decide(approval, "APPROVE")}><Check className="h-3.5 w-3.5" />Approve & execute</Button></div>}</div></article>)}</div>}
    </SectionCard>
  </Screen>;
}

export function TruthEnginePage() {
  const { toast, confirm } = useFeedback();
  const resource = useApiResource<AnyRecord>("/api/truth-engine");
  const retailers = useApiResource<{ retailers: AnyRecord[] }>("/api/retailers");
  const [error, setError] = useState<string | null>(null);
  const [paymentBusy, setPaymentBusy] = useState("");
  const [selectedRetailer, setSelectedRetailer] = useState("");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const payments = arr(resource.data?.payments);
  const disputes = arr(resource.data?.disputes);
  const accounts = arr(resource.data?.accounts);
  const conflicts = arr(resource.data?.conflicts);
  const refresh = async () => { await Promise.all([resource.reload(), retailers.reload()]); };

  const reconcile = (payment: AnyRecord, resolution: "ALLOCATE_FIFO" | "ALREADY_REFLECTED") => confirm({
    title: resolution === "ALLOCATE_FIFO" ? "Allocate payment to open invoices?" : "Mark payment as already reflected?",
    description: resolution === "ALLOCATE_FIFO" ? "This will verify the payment and allocate it FIFO across open invoices." : "This will prevent the payment being subtracted twice from the ledger.",
    confirmLabel: "Reconcile payment", onConfirm: async () => {
      setPaymentBusy(str(payment.id));
      try { await post("/api/truth-engine/reconcile", { paymentId: payment.id, resolution }); toast({ title: "Payment reconciled", variant: "success" }); await refresh(); }
      catch (reason) { setError(reason instanceof Error ? reason.message : "Reconciliation failed."); }
      finally { setPaymentBusy(""); }
    },
  });
  const resolveDispute = (dispute: AnyRecord, action: "APPROVE_CREDIT_NOTE" | "REJECT_DISPUTE") => confirm({
    title: action === "APPROVE_CREDIT_NOTE" ? "Approve credit note?" : "Reject this dispute?",
    description: `This changes the account's financial truth for ${str(obj(dispute.retailer).name)} and records a resolution note.`,
    confirmLabel: action === "APPROVE_CREDIT_NOTE" ? "Issue credit note" : "Reject dispute",
    danger: action === "REJECT_DISPUTE", onConfirm: async () => {
      const note = action === "APPROVE_CREDIT_NOTE" ? "Approved after accountant review in Financial Truth Engine." : "Rejected after review in Financial Truth Engine.";
      try { await post(`/api/truth-engine/disputes/${encodeURIComponent(str(dispute.id))}/resolve`, { action, note }); toast({ title: "Dispute resolved", variant: "success" }); await refresh(); }
      catch (reason) { setError(reason instanceof Error ? reason.message : "Dispute resolution failed."); }
    },
  });
  const recordVerified = async (event: FormEvent) => {
    event.preventDefault(); setError(null);
    try {
      await post("/api/truth-engine/payments/verified", { retailerId: selectedRetailer, amountRupees: Number(amount), method: "UPI", referenceNumber: reference || undefined });
      setAmount(""); setReference(""); toast({ title: "Verified payment recorded", description: "Invoice allocation has been applied to the live ledger.", variant: "success" }); await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Payment could not be recorded."); }
  };

  return <Screen eyebrow="FINANCIAL TRUTH ENGINE" title="Reconcile what is owed" description="Separate ledger balances, verified recovery, disputes and payment claims. All reconciliation writes use the existing audited API." action={<Button variant="outline" onClick={() => void refresh()}><RefreshCw className="h-4 w-4" />Refresh</Button>}>
    <ActionError error={error ?? resource.error ?? retailers.error} retry={() => void refresh()} />
    <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><MetricCard label="Accounts" value={String(accounts.length)} /><MetricCard label="Open conflicts" value={String(conflicts.length)} tone={conflicts.length ? "amber" : "emerald"} /><MetricCard label="Payment records" value={String(payments.length)} /><MetricCard label="Open disputes" value={String(disputes.filter((x) => !["RESOLVED_CREDIT", "REJECTED"].includes(str(x.status))).length)} tone="amber" /></div>
    <div className="grid gap-5 xl:grid-cols-[1.1fr_.9fr]">
      <SectionCard title="Account truth" description="Current balances are calculated from invoices, allocations, disputes and verified payments.">{resource.loading ? <LoadingPanel /> : <div className="space-y-2">{accounts.map((account) => <div key={str(account.id)} className="grid gap-3 rounded-lg border border-slate-100 p-3 sm:grid-cols-[1.4fr_repeat(3,1fr)] sm:items-center"><div><p className="text-sm font-semibold text-slate-800">{str(account.name)}</p><p className="text-[10px] text-slate-400">{str(account.code)} · {str(account.ageingBucket)} · {numberValue(account.maxDaysPastDue)} days</p></div><Amount label="Recorded" value={money(numberValue(account.recordedLedgerBalancePaise))} /><Amount label="Verified recoverable" value={money(numberValue(account.verifiedRecoverablePaise))} /><Amount label="Disputed / unallocated" value={`${money(numberValue(account.disputedAmountPaise))} / ${money(numberValue(account.unallocatedPaymentPaise))}`} /></div>)}{!accounts.length && <EmptyMessage title="No accounts found" description="Retailer balances will appear once the database is initialized." />}</div>}</SectionCard>
      <SectionCard title="Record verified payment" description="Use this only after matching against a bank statement or other trusted proof."><form onSubmit={(event) => void recordVerified(event)} className="grid gap-3 sm:grid-cols-2"><label className="form-field sm:col-span-2"><span>Retailer</span><Select required value={selectedRetailer} onChange={(event) => setSelectedRetailer(event.target.value)}><option value="">Choose a retailer</option>{(retailers.data?.retailers ?? []).map((r) => <option key={str(r.id)} value={str(r.id)}>{str(r.name)} · {str(r.code)}</option>)}</Select></label><label className="form-field"><span>Amount in rupees</span><Input type="number" min="0.01" step="0.01" required value={amount} onChange={(event) => setAmount(event.target.value)} /></label><label className="form-field"><span>Bank reference (optional)</span><Input value={reference} onChange={(event) => setReference(event.target.value)} /></label><div className="sm:col-span-2"><Button type="submit" disabled={!selectedRetailer || !amount}>Record verified payment</Button></div></form></SectionCard>
    </div>
    <div className="mt-5 grid gap-5 xl:grid-cols-2">
      <SectionCard title="Unreconciled payments" description="Claims remain unverified until you match or resolve them.">{payments.filter((p) => !["VERIFIED", "REFLECTED_ALREADY"].includes(str(p.verificationStatus))).length ? <div className="space-y-3">{payments.filter((p) => !["VERIFIED", "REFLECTED_ALREADY"].includes(str(p.verificationStatus))).map((payment) => <div key={str(payment.id)} className="rounded-lg border border-slate-100 p-3"><div className="flex flex-wrap justify-between gap-2"><div><p className="text-sm font-semibold text-slate-800">{str(obj(payment.retailer).name)} · {money(numberValue(payment.amountPaise))}</p><p className="mt-1 text-[10px] text-slate-500">{str(payment.method)} · {str(payment.referenceNumber, "No reference")} · {when(payment.receivedAt)}</p></div><StatusBadge value={str(payment.verificationStatus)} /></div><div className="mt-3 flex flex-wrap gap-2"><Button size="sm" onClick={() => reconcile(payment, "ALLOCATE_FIFO")} disabled={paymentBusy === payment.id}><CheckCircle2 className="h-3.5 w-3.5" />Allocate FIFO</Button><Button size="sm" variant="outline" onClick={() => reconcile(payment, "ALREADY_REFLECTED")} disabled={paymentBusy === payment.id}>Already in ledger</Button></div></div>)}</div> : <EmptyMessage title="No unreconciled payments" description="Payment claims awaiting review will show here." />}</SectionCard>
      <SectionCard title="Dispute queue" description="Resolve open disputes with an explicit note and audited ledger update.">{disputes.filter((d) => !["RESOLVED_CREDIT", "REJECTED"].includes(str(d.status))).length ? <div className="space-y-3">{disputes.filter((d) => !["RESOLVED_CREDIT", "REJECTED"].includes(str(d.status))).map((dispute) => <div key={str(dispute.id)} className="rounded-lg border border-slate-100 p-3"><div className="flex flex-wrap justify-between gap-2"><div><p className="text-sm font-semibold text-slate-800">{str(obj(dispute.retailer).name)} · {money(numberValue(dispute.amountPaise))}</p><p className="mt-1 text-xs text-slate-500">{str(dispute.type)} · {str(dispute.description)}</p></div><StatusBadge value={str(dispute.status)} /></div><div className="mt-3 flex flex-wrap gap-2"><Button size="sm" onClick={() => resolveDispute(dispute, "APPROVE_CREDIT_NOTE")}><Check className="h-3.5 w-3.5" />Approve credit</Button><Button size="sm" variant="outline" onClick={() => resolveDispute(dispute, "REJECT_DISPUTE")}><X className="h-3.5 w-3.5" />Reject</Button></div></div>)}</div> : <EmptyMessage title="No open disputes" description="Open retailer claims and unresolved delivery issues will be listed here." />}</SectionCard>
    </div>
  </Screen>;
}

function Amount({ label, value }: { label: string; value: string }) { return <div><p className="text-[10px] text-slate-400">{label}</p><p className="mt-0.5 text-xs font-semibold tabular-nums text-slate-800">{value}</p></div>; }

export function DigitalTwinPage() {
  const { toast } = useFeedback();
  const resource = useApiResource<AnyRecord>("/api/digital-twin");
  const [weights, setWeights] = useState({ overdueAmountWeight: .5, ageingWeight: .3, brokenPromiseWeight: .2 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const profiles = arr(resource.data?.profiles);
  const recompute = async () => {
    setBusy(true); setError(null);
    try { const result = await post<AnyRecord>("/api/digital-twin/recompute", weights); toast({ title: "Scores recomputed", variant: "success" }); await resource.reload(); if (result.weights) setWeights(result.weights as typeof weights); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not recompute scores."); }
    finally { setBusy(false); }
  };
  return <Screen eyebrow="RELATIONSHIP DIGITAL TWIN" title="Explainable account signals" description={str(resource.data?.disclaimer, "Operational heuristic scores; financial risk and relationship sensitivity are separate.")} action={<Button variant="outline" onClick={() => void resource.reload()}><RefreshCw className="h-4 w-4" />Refresh</Button>}>
    <ActionError error={error ?? resource.error} retry={() => void resource.reload()} />
    <SectionCard title="Scoring weights" description="Adjust these existing heuristic weights; they must sum to approximately 1.00." action={<Button size="sm" disabled={busy} onClick={() => void recompute()}>{busy ? "Recomputing…" : "Recompute scores"}</Button>}>
      <div className="grid gap-4 sm:grid-cols-3">{(["overdueAmountWeight", "ageingWeight", "brokenPromiseWeight"] as const).map((key) => <label key={key} className="form-field"><span>{key.replace("Weight", "").replace(/([A-Z])/g, " $1")}</span><Input type="number" min="0" max="1" step="0.05" value={weights[key]} onChange={(event) => setWeights((current) => ({ ...current, [key]: Number(event.target.value) }))} /></label>)}</div>
    </SectionCard>
    <div className="mt-5 grid gap-4 lg:grid-cols-2">{resource.loading ? <LoadingPanel /> : profiles.map((profile, index) => <Card key={str(profile.retailerId, String(index))}><CardContent className="p-5"><div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700">{str(profile.scenarioTag, "Account")}</p><h2 className="mt-1 text-base font-semibold text-slate-900">{str(profile.retailerName)}</h2></div><div className="rounded-xl bg-emerald-50 px-3 py-2 text-center"><p className="text-xl font-bold text-emerald-800">{numberValue(profile.collectionPriority)}</p><p className="text-[9px] uppercase text-emerald-700">Priority</p></div></div><div className="mt-4 grid grid-cols-3 gap-2">{[["Reliability", profile.paymentReliability], ["Sensitivity", profile.relationshipSensitivity], ["Contact", profile.contactConfidence]].map(([label, value]) => <div key={String(label)} className="rounded-lg bg-slate-50 p-2.5"><p className="text-sm font-bold text-slate-800">{numberValue(value)}</p><p className="text-[10px] text-slate-500">{String(label)}</p></div>)}</div><div className="mt-4 flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-slate-500">Verified recoverable: <b className="text-slate-800">{money(numberValue(profile.verifiedRecoverablePaise))}</b></p><StatusBadge value={str(profile.recommendedMaxTone, "GENTLE")} /></div><div className="mt-3 border-t border-slate-100 pt-3"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Score factors</p><div className="mt-2 flex flex-wrap gap-1.5">{Object.entries(obj(profile.factorBreakdown)).map(([key, value]) => <span key={key} className="rounded-md bg-slate-50 px-2 py-1 text-[10px] text-slate-600">{key}: {String(value)}</span>)}</div></div></CardContent></Card>)}</div>
  </Screen>;
}

export function MissionsPage() {
  const { toast } = useFeedback();
  const resource = useApiResource<{ missions: AnyRecord[] }>("/api/missions");
  const [target, setTarget] = useState("100000");
  const [title, setTitle] = useState("Weekly collection target");
  const [effort, setEffort] = useState("MEDIUM");
  const [protection, setProtection] = useState("HIGH");
  const [plan, setPlan] = useState<AnyRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generate = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(null);
    try { const result = await post<{ plan: AnyRecord }>("/api/missions/plan", { title, targetAmountRupees: Number(target), maxEffort: effort, relationshipProtection: protection, persist: true }); setPlan(result.plan); toast({ title: "Mission plan created", description: "The proposed actions remain subject to the approval queue.", variant: "success" }); await resource.reload(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not create a mission plan."); }
    finally { setBusy(false); }
  };
  const createApprovals = async () => {
    if (!plan) return;
    setBusy(true); setError(null);
    try { const actions = arr(plan.rankedActions).map((action) => ({ retailerId: str(action.retailerId), actionType: str(action.actionType), tone: str(action.tone), eligibleBalancePaise: numberValue(action.eligibleBalancePaise), rationale: str(action.rationale) })); const result = await post<AnyRecord>("/api/missions/create-approvals", { actions }); toast({ title: "Mission actions prepared", description: `${numberValue(result.createdCount)} approval requests or field tasks created.`, variant: "success" }); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not prepare mission actions."); }
    finally { setBusy(false); }
  };
  return <Screen eyebrow="CASH FLOW MISSION" title="Plan a recovery target" description="Model conservative, expected and optimistic recovery using verified account balances and relationship protection rules.">
    <ActionError error={error ?? resource.error} retry={() => void resource.reload()} />
    <div className="grid gap-5 xl:grid-cols-[.8fr_1.2fr]">
      <SectionCard title="Mission parameters" description="The saved plan is an estimate; creating the mission does not send messages."><form className="space-y-3" onSubmit={(event) => void generate(event)}><label className="form-field"><span>Mission name</span><Input value={title} onChange={(event) => setTitle(event.target.value)} /></label><label className="form-field"><span>Target amount (₹)</span><Input type="number" min="1" required value={target} onChange={(event) => setTarget(event.target.value)} /></label><div className="grid grid-cols-2 gap-3"><label className="form-field"><span>Maximum effort</span><Select value={effort} onChange={(event) => setEffort(event.target.value)}><option>LOW</option><option>MEDIUM</option><option>HIGH</option></Select></label><label className="form-field"><span>Relationship protection</span><Select value={protection} onChange={(event) => setProtection(event.target.value)}><option>STANDARD</option><option>HIGH</option><option>STRICT</option></Select></label></div><Button type="submit" disabled={busy} className="w-full"><Activity className="h-4 w-4" />{busy ? "Planning…" : "Generate live plan"}</Button></form></SectionCard>
      <SectionCard title="Recovery forecast" description="Recommendations are based on the current account truth and guardrails." action={plan && <Button size="sm" disabled={busy || !arr(plan.rankedActions).length} onClick={() => void createApprovals()}>Prepare approval actions</Button>}>
        {!plan ? <EmptyMessage title="No plan generated" description="Set a target and generate a plan to review expected recovery and eligible actions." /> : <><div className="grid gap-3 sm:grid-cols-3"><MetricCard label="Conservative" value={money(numberValue(plan.conservativePaise))} tone="slate" /><MetricCard label="Expected" value={money(numberValue(plan.expectedPaise))} tone="emerald" /><MetricCard label="Optimistic" value={money(numberValue(plan.optimisticPaise))} tone="amber" /></div><p className="mt-4 rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-600">{str(plan.shortfallExplanation)}</p><div className="mt-4 space-y-2">{arr(plan.rankedActions).map((action, index) => <div key={`${str(action.retailerId)}-${index}`} className="rounded-lg border border-slate-100 p-3"><div className="flex flex-wrap justify-between gap-2"><p className="text-sm font-semibold text-slate-800">{str(action.retailerName)}</p><StatusBadge value={str(action.actionType)} /></div><p className="mt-1 text-xs text-slate-500">{str(action.rationale)}</p><p className="mt-2 text-[10px] text-slate-500">Eligible {money(numberValue(action.eligibleBalancePaise))} · expected {money(numberValue(action.expectedPaise))} · {str(action.effort)} effort</p></div>)}</div></>}
      </SectionCard>
    </div>
    <SectionCard title="Saved missions" description="Existing persisted plans from the mission API." className="mt-5">{resource.loading ? <LoadingPanel /> : resource.data?.missions.length ? <div className="grid gap-3 md:grid-cols-2">{resource.data.missions.map((mission) => <div key={str(mission.id)} className="rounded-lg border border-slate-100 p-4"><div className="flex justify-between gap-2"><p className="text-sm font-semibold text-slate-800">{str(mission.title)}</p><StatusBadge value={str(mission.status)} /></div><p className="mt-2 text-xs text-slate-500">Target {money(numberValue(mission.targetAmountPaise))} · expected {money(numberValue(mission.expectedPaise))}</p><p className="mt-1 text-[10px] text-slate-400">Due {when(mission.targetDeadline)} · {str(mission.relationshipProtection)} protection</p></div>)}</div> : <EmptyMessage title="No saved missions" description="Generated plans are recorded here." />}</SectionCard>
  </Screen>;
}

export function StrategyPage() {
  const { toast } = useFeedback();
  const retailers = useApiResource<{ retailers: AnyRecord[] }>("/api/retailers");
  const [retailerId, setRetailerId] = useState("");
  const [focus, setFocus] = useState("BALANCED");
  const [strategies, setStrategies] = useState<AnyRecord[]>([]);
  const [summary, setSummary] = useState<AnyRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const simulate = async () => {
    if (!retailerId) return;
    setBusy(true); setError(null);
    try {
      const result = await post<AnyRecord>(`/api/strategy-lab/${encodeURIComponent(retailerId)}/simulate`, { priorityFocus: focus });
      setSummary(result); setStrategies(arr(result.strategies));
      toast({ title: "Strategies compared", description: "Estimates are simulated from the current account snapshot.", variant: "success" });
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not simulate strategies."); }
    finally { setBusy(false); }
  };
  const chosen = retailers.data?.retailers.find((item) => item.id === retailerId);
  return <Screen eyebrow="COLLECTION STRATEGY SIMULATOR" title="Compare safe next steps" description="Compare the existing strategies against live balances, contact verification and relationship constraints. Estimates are not promises of collection.">
    <ActionError error={error ?? retailers.error} retry={() => void retailers.reload()} />
    <SectionCard title="Choose an account and focus" description="The simulator ranks actions using the selected relationship or speed preference.">
      <div className="grid gap-3 sm:grid-cols-[1fr_220px_auto] sm:items-end"><label className="form-field"><span>Retailer account</span><Select value={retailerId} onChange={(event) => setRetailerId(event.target.value)}><option value="">Choose a retailer</option>{(retailers.data?.retailers ?? []).map((r) => <option key={str(r.id)} value={str(r.id)}>{str(r.name)} · {str(r.code)}</option>)}</Select></label><label className="form-field"><span>Priority focus</span><Select value={focus} onChange={(event) => setFocus(event.target.value)}><option value="RELATIONSHIP">Protect relationship</option><option value="BALANCED">Balanced</option><option value="SPEED">Collection speed</option></Select></label><Button disabled={!retailerId || busy} onClick={() => void simulate()}><Activity className="h-4 w-4" />{busy ? "Simulating…" : "Compare strategies"}</Button></div>
    </SectionCard>
    {summary && <div className="mt-5 grid gap-5 xl:grid-cols-[.7fr_1.3fr]"><SectionCard title={str(summary.retailerName)} description="Financial and relationship signals used by the simulation."><div className="space-y-3"><Amount label="Verified recoverable" value={money(numberValue(obj(summary.truth).verifiedRecoverablePaise))} /><Amount label="Recorded balance" value={money(numberValue(obj(summary.truth).recordedLedgerBalancePaise))} /><Amount label="Priority score" value={`${numberValue(obj(summary.twin).collectionPriority)}/100`} /><Amount label="Relationship sensitivity" value={`${numberValue(obj(summary.twin).relationshipSensitivity)}/100`} />{chosen && <div className="border-t border-slate-100 pt-3"><p className="text-[10px] font-semibold uppercase text-slate-400">Account guardrails</p><p className="mt-1 text-xs leading-5 text-slate-600">{chosen.formalRemindersBlocked ? "Formal reminders blocked" : "Formal reminders allowed by account policy"} · {str(chosen.contactStatus)} contact · maximum tone {str(chosen.maxPermittedTone)}</p></div>}</div></SectionCard>
      <SectionCard title="Ranked strategies" description="Recommended option is highlighted. Estimates and reasons come from the strategy engine.">{strategies.length ? <div className="space-y-3">{strategies.map((strategy, index) => <div key={`${str(strategy.strategyKey)}-${index}`} className={`rounded-xl border p-4 ${Boolean(strategy.isRecommended) ? "border-emerald-300 bg-emerald-50/40" : "border-slate-100"}`}><div className="flex flex-wrap items-center justify-between gap-2"><div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold text-slate-900">{str(strategy.label)}</h3>{Boolean(strategy.isRecommended) && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">Recommended</span>}</div><StatusBadge value={str(strategy.relationshipRisk)} /></div><p className="mt-2 text-xs leading-5 text-slate-600">{str(strategy.rationale)}</p><div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[10px] text-slate-500"><span>Estimated range: {money(numberValue(strategy.estRecoveryMinPaise))}–{money(numberValue(strategy.estRecoveryMaxPaise))}</span><span>{numberValue(strategy.estDaysToRecover)} days</span><span>{str(strategy.collectionEffort)} effort</span><span>Evidence: {str(strategy.evidenceQuality)}</span></div>{!Boolean(strategy.eligible) && <p className="mt-2 text-[10px] text-rose-600">{str(strategy.ineligibleReason)}</p>}</div>)}</div> : <EmptyMessage title="No strategies returned" description="Choose another account and run the simulator again." />}</SectionCard></div>}
  </Screen>;
}

export function PromisesPage() {
  const { toast } = useFeedback();
  const resource = useApiResource<{ promises: AnyRecord[] }>("/api/promises");
  const retailers = useApiResource<{ retailers: AnyRecord[] }>("/api/retailers");
  const [retailerId, setRetailerId] = useState("");
  const [rawExpression, setRawExpression] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const createPromise = async (event: FormEvent) => {
    event.preventDefault(); setError(null); setBusy("new");
    try { const result = await post<AnyRecord>("/api/promises", { retailerId, rawExpression, fallbackAmountRupees: amount ? Number(amount) : undefined }); setRawExpression(""); setAmount(""); toast({ title: obj(result.parsed).isAmbiguous ? "Promise needs clarification" : "Promise recorded", description: "The original wording has been preserved for review.", variant: "success" }); await resource.reload(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not record the promise."); }
    finally { setBusy(""); }
  };
  const updateStatus = async (promise: AnyRecord, status: string) => {
    setBusy(str(promise.id)); setError(null);
    try { await post(`/api/promises/${encodeURIComponent(str(promise.id))}`, { status }, "PATCH"); toast({ title: "Promise status updated", variant: "success" }); await resource.reload(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update promise."); }
    finally { setBusy(""); }
  };
  const promises = resource.data?.promises ?? [];
  return <Screen eyebrow="PROMISE-TO-PAY TRACKER" title="Track commitments clearly" description="Capture the retailer's own words, preserve ambiguous dates for clarification and update outcomes as payments arrive.">
    <ActionError error={error ?? resource.error ?? retailers.error} retry={() => void resource.reload()} />
    <SectionCard title="Record a payment promise" description="Use a clear date or the exact words spoken. The parser flags ambiguous timing rather than inventing a date."><form className="grid gap-3 lg:grid-cols-[1fr_1.4fr_180px_auto] lg:items-end" onSubmit={(event) => void createPromise(event)}><label className="form-field"><span>Retailer</span><Select required value={retailerId} onChange={(event) => setRetailerId(event.target.value)}><option value="">Choose account</option>{(retailers.data?.retailers ?? []).map((r) => <option key={str(r.id)} value={str(r.id)}>{str(r.name)}</option>)}</Select></label><label className="form-field"><span>Promise wording</span><Input required minLength={1} placeholder="e.g. I will pay ₹25,000 by 18 December" value={rawExpression} onChange={(event) => setRawExpression(event.target.value)} /></label><label className="form-field"><span>Amount if unclear (₹)</span><Input type="number" min="0" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></label><Button type="submit" disabled={busy === "new" || !retailerId}><CheckCircle2 className="h-4 w-4" />Record</Button></form></SectionCard>
    <SectionCard title="Recorded promises" description="Promises are ordered by entry time, with original expressions and current status." className="mt-5">{resource.loading ? <LoadingPanel /> : !promises.length ? <EmptyMessage title="No promises yet" description="New and imported promises will appear here." /> : <div className="overflow-x-auto"><table className="data-table"><thead><tr><th>Retailer</th><th>Promise date</th><th>Amount</th><th>Original wording</th><th>Status</th><th>Update</th></tr></thead><tbody>{promises.map((promise) => <tr key={str(promise.id)}><td><p className="font-semibold text-slate-800">{str(obj(promise.retailer).name)}</p><p className="text-[10px] text-slate-400">{str(obj(promise.retailer).code)}</p></td><td>{when(promise.promisedDate)}{Boolean(promise.isAmbiguous) && <p className="text-[10px] text-amber-700">Clarification needed</p>}</td><td className="font-semibold">{money(numberValue(promise.amountPaise))}</td><td className="max-w-[250px] whitespace-normal text-xs text-slate-600">{str(promise.rawExpression)}</td><td><StatusBadge value={str(promise.status)} /></td><td><Select aria-label="Update promise status" value={str(promise.status)} disabled={busy === promise.id} onChange={(event) => void updateStatus(promise, event.target.value)}><option value="PENDING">Pending</option><option value="FULFILLED">Fulfilled</option><option value="PARTIAL">Partial</option><option value="BROKEN">Broken</option><option value="RESCHEDULED">Rescheduled</option></Select></td></tr>)}</tbody></table></div>}</SectionCard>
  </Screen>;
}

export function SalesmanPage() {
  const { toast } = useFeedback();
  const resource = useApiResource<AnyRecord>("/api/salesman/workspace");
  const retailers = arr(resource.data?.retailers);
  const tasks = arr(resource.data?.tasks);
  const notes = arr(resource.data?.notes);
  const [retailerId, setRetailerId] = useState("");
  const [rawText, setRawText] = useState("");
  const [outcome, setOutcome] = useState("Visit update confirmed");
  const [extraction, setExtraction] = useState<AnyRecord | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<string | null>(null);
  const extract = async (event: FormEvent) => {
    event.preventDefault(); setError(null); setBusy("extract");
    try { setExtraction(await post<AnyRecord>("/api/salesman/notes/extract", { retailerId, rawText, inputMode: "TEXT" })); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not extract note events."); }
    finally { setBusy(""); }
  };
  const confirmNote = async () => {
    if (!extraction) return;
    setBusy("confirm"); setError(null);
    try { await post("/api/salesman/notes/confirm", { retailerId, rawText, inputMode: "TEXT", visitOutcome: outcome, extractedEvents: arr(extraction.extractedEvents) }); setExtraction(null); setRawText(""); toast({ title: "Field note confirmed", description: "Structured claims were applied using the existing guardrails.", variant: "success" }); await resource.reload(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not confirm field note."); }
    finally { setBusy(""); }
  };
  const completeTask = async (task: AnyRecord) => {
    const outcomeNote = window.prompt(`Outcome for: ${str(task.title)}`, "Visit completed; account details confirmed.");
    if (!outcomeNote?.trim()) return;
    setBusy(str(task.id)); setError(null);
    try { await post(`/api/salesman/tasks/${encodeURIComponent(str(task.id))}/complete`, { outcomeNote }); toast({ title: "Task completed", variant: "success" }); await resource.reload(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not complete task."); }
    finally { setBusy(""); }
  };
  return <Screen eyebrow="SALESMAN COPILOT · BITTU" title="Field work, connected to account truth" description="Review visit tasks, record notes and inspect extracted payment or contact claims before confirming them.">
    <ActionError error={error ?? resource.error} retry={() => void resource.reload()} />
    <div className="mb-5 grid gap-4 sm:grid-cols-3"><MetricCard label="Open field tasks" value={String(tasks.filter((x) => x.status === "OPEN").length)} tone="amber" /><MetricCard label="Recorded field notes" value={String(notes.length)} /><MetricCard label="Route planning" value={resource.data?.routePlanningAvailable ? "Available" : "Needs location checks"} tone={resource.data?.routePlanningAvailable ? "emerald" : "slate"} /></div>
    <div className="grid gap-5 xl:grid-cols-[1fr_1fr]">
      <SectionCard title="Visit tasks" description="Contact and store verification tasks take priority over outbound reminders.">{resource.loading ? <LoadingPanel /> : tasks.length ? <div className="space-y-2">{tasks.map((task, index) => <div key={str(task.id, String(index))} className="rounded-lg border border-slate-100 p-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold text-slate-800">{str(task.title)}</p><StatusBadge value={str(task.priority)} /></div><p className="mt-1 text-xs text-slate-500">{str(obj(task.retailer).name)} · {str(obj(task.retailer).area)} · {str(task.taskType)}</p></div><StatusBadge value={str(task.status)} /></div><p className="mt-2 text-[10px] text-slate-400">Due {when(task.dueDate)} · visit order {str(task.visitOrder)}</p>{task.status === "OPEN" && <Button size="sm" variant="outline" className="mt-3" disabled={busy === task.id} onClick={() => void completeTask(task)}><Check className="h-3.5 w-3.5" />Complete task</Button>}</div>)}</div> : <EmptyMessage title="No field tasks" description="Verification and collection visits created by existing workflows will appear here." />}</SectionCard>
      <SectionCard title="Capture a field note" description="Extract events first; review the output, then confirm to persist the note and any supported structured events."><form className="space-y-3" onSubmit={(event) => void extract(event)}><label className="form-field"><span>Retailer</span><Select required value={retailerId} onChange={(event) => { setRetailerId(event.target.value); setExtraction(null); }}><option value="">Choose account</option>{retailers.map((r) => <option key={str(r.id)} value={str(r.id)}>{str(r.name)}</option>)}</Select></label><label className="form-field"><span>Field note / voice transcript</span><Textarea required minLength={2} rows={4} placeholder="Add a visit note, promise, payment claim or updated phone number…" value={rawText} onChange={(event) => { setRawText(event.target.value); setExtraction(null); }} /></label><label className="form-field"><span>Visit outcome</span><Input value={outcome} onChange={(event) => setOutcome(event.target.value)} /></label><Button type="submit" disabled={!retailerId || busy === "extract"}><Sparkles className="h-4 w-4" />Extract and review</Button></form>
        {extraction && <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4"><p className="text-xs font-semibold text-amber-900">Review before applying</p>{arr(extraction.extractedEvents).length ? <ul className="mt-2 space-y-2">{arr(extraction.extractedEvents).map((ev, index) => <li key={index} className="rounded-lg bg-white/80 p-2 text-xs text-slate-700"><b>{str(ev.type)}</b> · {str(ev.detail, ev.promisedDateISO ? `Promise date ${when(ev.promisedDateISO)}` : "Review structured event")}{numberValue(ev.amountPaise) > 0 && <span> · {money(numberValue(ev.amountPaise))}</span>}</li>)}</ul> : <p className="mt-2 text-xs text-slate-600">No structured events detected. The note itself can still be saved.</p>}<Button className="mt-3" size="sm" disabled={busy === "confirm"} onClick={() => void confirmNote()}><Check className="h-3.5 w-3.5" />Confirm field update</Button></div>}
      </SectionCard>
    </div>
    <SectionCard title="Recent field notes" description="Latest confirmed notes entered by field staff." className="mt-5">{notes.length ? <div className="grid gap-2 md:grid-cols-2">{notes.map((note, index) => <div key={str(note.id, String(index))} className="rounded-lg border border-slate-100 p-3"><p className="text-[10px] text-slate-400">{str(obj(note.retailer).name)} · {when(note.recordedAt)}</p><p className="mt-1 text-xs leading-5 text-slate-700">{str(note.rawText)}</p><p className="mt-1 text-[10px] text-slate-500">{str(note.authorName)} · {str(note.visitOutcome)}</p></div>)}</div> : <EmptyMessage title="No confirmed notes" description="Confirmed field notes will be listed here." />}</SectionCard>
  </Screen>;
}

export function SimulatorPage() {
  const { toast } = useFeedback();
  const conversations = useApiResource<{ conversations: AnyRecord[] }>("/api/simulator/conversations");
  const retailers = useApiResource<{ retailers: AnyRecord[] }>("/api/retailers");
  const [retailerId, setRetailerId] = useState("");
  const [messageText, setMessageText] = useState("");
  const [language, setLanguage] = useState("hinglish");
  const [amount, setAmount] = useState("");
  const [result, setResult] = useState<AnyRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const simulate = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(null); setResult(null);
    try { const data = await post<AnyRecord>("/api/simulator/reply", { retailerId, messageText, language, ...(amount ? { claimedAmountRupees: Number(amount) } : {}) }); setResult(data); setMessageText(""); toast({ title: "Simulated reply recorded", description: str(data.sideEffectSummary), variant: "success" }); await conversations.reload(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not run the conversation simulator."); }
    finally { setBusy(false); }
  };
  const retailer = retailers.data?.retailers.find((r) => r.id === retailerId);
  return <Screen eyebrow="WHATSAPP CONVERSATION SIMULATOR" title="Test a customer response safely" description="Simulate a retailer message and review how existing policy, payment-claim and promise workflows respond. No message is sent to WhatsApp.">
    <ActionError error={error ?? conversations.error ?? retailers.error} retry={() => void conversations.reload()} />
    <div className="grid gap-5 xl:grid-cols-[.9fr_1.1fr]">
      <SectionCard title="Simulate inbound message" description="Choose an account and enter what the retailer said."><form className="space-y-3" onSubmit={(event) => void simulate(event)}><label className="form-field"><span>Retailer</span><Select required value={retailerId} onChange={(event) => setRetailerId(event.target.value)}><option value="">Choose account</option>{(retailers.data?.retailers ?? []).map((r) => <option key={str(r.id)} value={str(r.id)}>{str(r.name)}</option>)}</Select></label><label className="form-field"><span>Incoming message</span><Textarea rows={5} minLength={2} required placeholder="e.g. I will pay ₹20,000 next Friday" value={messageText} onChange={(event) => setMessageText(event.target.value)} /></label><div className="grid grid-cols-2 gap-3"><label className="form-field"><span>Language</span><Select value={language} onChange={(event) => setLanguage(event.target.value)}><option value="hinglish">Hinglish</option><option value="en">English</option><option value="hi">Hindi</option><option value="pa">Punjabi</option></Select></label><label className="form-field"><span>Claimed amount (₹, optional)</span><Input type="number" min="0" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></label></div><Button type="submit" disabled={!retailerId || busy}><MessageCircle className="h-4 w-4" />{busy ? "Simulating…" : "Run simulation"}</Button></form>
        {retailer && <div className="mt-4 rounded-lg bg-slate-50 p-3"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Account guardrails</p><p className="mt-1 text-xs text-slate-600">{retailer.optOut ? "Opted out" : "Contactable"} · {retailer.formalRemindersBlocked ? "Formal reminders blocked" : "Formal reminders permitted"} · {str(retailer.contactStatus)} contact</p></div>}
        {result && <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4"><div className="flex flex-wrap items-center gap-2"><StatusBadge value={str(result.intent)} /><p className="text-xs font-semibold text-emerald-900">Simulation result</p></div><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-700">{str(obj(result.outboundMsg).content)}</p><p className="mt-2 text-[10px] text-emerald-800">{str(result.sideEffectSummary)}</p></div>}
      </SectionCard>
      <SectionCard title="Recent conversations" description="Latest simulated conversations and their message history." action={<Button size="sm" variant="ghost" onClick={() => void conversations.reload()}><RefreshCw className="h-3.5 w-3.5" /></Button>}>
        {conversations.loading ? <LoadingPanel /> : !conversations.data?.conversations.length ? <EmptyMessage title="No simulated conversations" description="Run a simulation to see the inbound message, agent response and recorded side effects." /> : <div className="space-y-3">{conversations.data.conversations.map((conversation, index) => <div key={str(conversation.id, String(index))} className="rounded-lg border border-slate-100 p-3"><div className="flex flex-wrap justify-between gap-2"><p className="text-sm font-semibold text-slate-800">{str(obj(conversation.retailer).name)}</p><p className="text-[10px] text-slate-400">{when(conversation.updatedAt ?? conversation.createdAt)}</p></div><div className="mt-2 space-y-2">{arr(conversation.messages).slice(-4).map((message, messageIndex) => <div key={str(message.id, String(messageIndex))} className={`rounded-lg p-2.5 ${message.senderType === "AGENT" ? "bg-emerald-50" : "bg-slate-50"}`}><p className="text-[9px] font-semibold uppercase tracking-wide text-slate-400">{str(message.senderType)} · {str(message.intent, "message")}</p><p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-slate-700">{str(message.content)}</p></div>)}</div></div>)}</div>}
      </SectionCard>
    </div>
  </Screen>;
}

export function PortalPage() {
  const { toast } = useFeedback();
  const retailers = useApiResource<{ retailers: AnyRecord[] }>("/api/retailers");
  const session = useApiResource<AnyRecord>("/api/auth/session");
  const [retailerId, setRetailerId] = useState("");
  const portalPath = `/api/portal/me${retailerId ? `?retailerId=${encodeURIComponent(retailerId)}` : ""}`;
  const portal = useApiResource<AnyRecord>(portalPath);
  const [promiseText, setPromiseText] = useState("");
  const [disputeType, setDisputeType] = useState("DAMAGED_STOCK");
  const [disputeAmount, setDisputeAmount] = useState("");
  const [disputeDescription, setDisputeDescription] = useState("");
  const [instalmentAmount, setInstalmentAmount] = useState("");
  const [instalments, setInstalments] = useState("3");
  const [evidenceTitle, setEvidenceTitle] = useState("");
  const [evidenceAmount, setEvidenceAmount] = useState("");
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<string | null>(null);
  const user = obj(session.data?.user);
  const retailerScoped = user.role === "RETAILER";
  const profile = obj(portal.data?.profile);
  const retailer = obj(profile.retailer);
  const truth = obj(profile.truth);
  const invoices = arr(retailer.invoices);
  useEffect(() => {
    if (!retailerScoped && !retailerId && retailers.data?.retailers.length) setRetailerId(str(retailers.data.retailers[0].id, ""));
  }, [retailerScoped, retailerId, retailers.data]);
  const reload = async () => { await Promise.all([portal.reload(), retailers.reload()]); };
  const request = async (label: string, path: string, body: unknown) => {
    setBusy(label); setError(null);
    try { await post(path, body); toast({ title: "Portal request submitted", description: "Your request is recorded for the accounts team.", variant: "success" }); await portal.reload(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not submit portal request."); }
    finally { setBusy(""); }
  };
  const sendPromise = (event: FormEvent) => { event.preventDefault(); void request("promise", "/api/portal/promise", { retailerId: retailerScoped ? undefined : retailerId || undefined, rawExpression: promiseText }); setPromiseText(""); };
  const sendDispute = (event: FormEvent) => { event.preventDefault(); void request("dispute", "/api/portal/dispute", { retailerId: retailerScoped ? undefined : retailerId || undefined, type: disputeType, amountRupees: Number(disputeAmount), description: disputeDescription }); setDisputeAmount(""); setDisputeDescription(""); };
  const sendInstalment = (event: FormEvent) => { event.preventDefault(); void request("instalment", "/api/portal/instalment", { retailerId: retailerScoped ? undefined : retailerId || undefined, numInstalments: Number(instalments), totalRupees: Number(instalmentAmount) }); setInstalmentAmount(""); };
  const sendEvidence = async (event: FormEvent) => {
    event.preventDefault(); setBusy("evidence"); setError(null);
    try {
      const form = new FormData();
      if (!retailerScoped && retailerId) form.append("retailerId", retailerId);
      form.append("title", evidenceTitle);
      if (evidenceAmount) form.append("claimedAmountRupees", evidenceAmount);
      if (evidenceFile) form.append("file", evidenceFile);
      await apiFetch("/api/portal/evidence", { method: "POST", body: form });
      toast({ title: "Evidence submitted", description: "Uploaded proof remains unverified until it is matched against a bank record.", variant: "success" });
      setEvidenceTitle(""); setEvidenceAmount(""); setEvidenceFile(null); await portal.reload();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not submit evidence."); }
    finally { setBusy(""); }
  };
  const downloadStatement = async () => {
    setError(null);
    try {
      const response = await fetch(`/api/portal/statement.csv${!retailerScoped && retailerId ? `?retailerId=${encodeURIComponent(retailerId)}` : ""}`, { headers: getAuthHeaders() });
      if (!response.ok) throw new Error(`Statement download failed (${response.status}).`);
      const blob = await response.blob(); const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = `${str(retailer.code, "retailer")}-statement.csv`; anchor.click(); URL.revokeObjectURL(url);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not download statement."); }
  };

  return <Screen eyebrow="RETAILER PAYMENT PORTAL" title="Self-service account portal" description="Retailers can review their balance, share a promise, raise a dispute, request instalments and submit payment evidence. Submitted claims do not mark an account paid.">
    <ActionError error={error ?? portal.error ?? session.error ?? retailers.error} retry={() => void reload()} />
    {!retailerScoped && <SectionCard title="Preview retailer portal" description="Choose a seeded account to preview the same portal flows available to a retailer account." className="mb-5"><div className="max-w-md"><label className="form-field"><span>Retailer account</span><Select value={retailerId} onChange={(event) => setRetailerId(event.target.value)}><option value="">Choose account</option>{(retailers.data?.retailers ?? []).map((r) => <option key={str(r.id)} value={str(r.id)}>{str(r.name)} · {str(r.code)}</option>)}</Select></label></div></SectionCard>}
    {!retailerScoped && !retailerId ? <EmptyMessage title="Choose an account" description="Select a retailer to load its portal profile." /> : portal.loading ? <LoadingPanel /> : !portal.data ? <EmptyMessage title="Choose an account" description="Select a retailer to load its portal profile." /> : <>
      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><MetricCard label="Recorded balance" value={money(numberValue(truth.recordedLedgerBalancePaise))} /><MetricCard label="Verified recoverable" value={money(numberValue(truth.verifiedRecoverablePaise))} tone="emerald" /><MetricCard label="Disputed balance" value={money(numberValue(truth.disputedAmountPaise))} tone="amber" /><MetricCard label="Days past due" value={String(numberValue(truth.maxDaysPastDue))} /></div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4"><div><p className="text-sm font-semibold text-slate-800">{str(retailer.name)} · {str(retailer.code)}</p><p className="mt-1 text-xs text-slate-500">{str(retailer.ownerName)} · {str(retailer.area)}</p></div><div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={() => void downloadStatement()}><Download className="h-3.5 w-3.5" />Download statement</Button>{typeof portal.data.paymentLink === "string" && <a className="inline-flex h-8 items-center gap-2 rounded-lg bg-emerald-800 px-3 text-xs font-medium text-white" href={portal.data.paymentLink} target="_blank" rel="noreferrer">Open test payment link<ChevronRight className="h-3.5 w-3.5" /></a>}</div></div>
      <div className="grid gap-5 xl:grid-cols-2">
        <SectionCard title="Share a payment promise" description="A promise is a commitment to review, not a payment confirmation."><form className="space-y-3" onSubmit={sendPromise}><label className="form-field"><span>Promise wording and date</span><Input required minLength={2} placeholder="I can pay ₹15,000 on 20 December" value={promiseText} onChange={(event) => setPromiseText(event.target.value)} /></label><Button type="submit" disabled={busy === "promise"}>{busy === "promise" ? "Submitting…" : "Submit promise"}</Button></form></SectionCard>
        <SectionCard title="Raise an invoice dispute" description="The disputed amount is excluded from collection until reviewed."><form className="space-y-3" onSubmit={sendDispute}><div className="grid grid-cols-2 gap-3"><label className="form-field"><span>Reason</span><Select value={disputeType} onChange={(event) => setDisputeType(event.target.value)}><option value="DAMAGED_STOCK">Damaged stock</option><option value="SHORT_DELIVERY">Short delivery</option><option value="RATE_DIFFERENCE">Rate difference</option><option value="ALREADY_PAID">Already paid</option></Select></label><label className="form-field"><span>Amount (₹)</span><Input required min="0.01" step="0.01" type="number" value={disputeAmount} onChange={(event) => setDisputeAmount(event.target.value)} /></label></div><label className="form-field"><span>What happened?</span><Textarea required minLength={4} rows={2} value={disputeDescription} onChange={(event) => setDisputeDescription(event.target.value)} /></label><Button type="submit" variant="outline" disabled={busy === "dispute"}>Submit dispute</Button></form></SectionCard>
        <SectionCard title="Request instalments" description="An instalment request is sent for owner approval before confirmation."><form className="grid gap-3 sm:grid-cols-[1fr_160px_auto] sm:items-end" onSubmit={sendInstalment}><label className="form-field"><span>Total (₹)</span><Input required type="number" min="0.01" step="0.01" value={instalmentAmount} onChange={(event) => setInstalmentAmount(event.target.value)} /></label><label className="form-field"><span>Weekly parts</span><Select value={instalments} onChange={(event) => setInstalments(event.target.value)}>{[2, 3, 4, 5, 6].map((n) => <option key={n}>{n}</option>)}</Select></label><Button type="submit" variant="outline" disabled={busy === "instalment"}>Request plan</Button></form></SectionCard>
        <SectionCard title="Share payment evidence" description="Screenshots and claims stay unverified until the bank record is checked."><form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void sendEvidence(event)}><label className="form-field sm:col-span-2"><span>Evidence title</span><Input required value={evidenceTitle} onChange={(event) => setEvidenceTitle(event.target.value)} placeholder="UPI transfer receipt" /></label><label className="form-field"><span>Claimed amount (₹)</span><Input type="number" min="0.01" step="0.01" value={evidenceAmount} onChange={(event) => setEvidenceAmount(event.target.value)} /></label><label className="form-field"><span>Receipt file</span><Input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" onChange={(event) => setEvidenceFile(event.target.files?.[0] ?? null)} /></label><Button type="submit" variant="outline" disabled={busy === "evidence"}>Upload evidence</Button></form></SectionCard>
      </div>
      <SectionCard title="Invoice statement" description="Current invoice balances from the same account snapshot." className="mt-5">{invoices.length ? <div className="overflow-x-auto"><table className="data-table"><thead><tr><th>Invoice</th><th>Due date</th><th>Total</th><th>Paid</th><th>Disputed</th><th>Status</th></tr></thead><tbody>{invoices.map((invoice) => <tr key={str(invoice.id)}><td className="font-semibold">{str(invoice.invoiceNumber)}</td><td>{when(invoice.dueDate)}</td><td>{money(numberValue(invoice.totalAmountPaise))}</td><td>{money(numberValue(invoice.paidAmountPaise))}</td><td>{money(numberValue(invoice.disputedPaise))}</td><td><StatusBadge value={str(invoice.status)} /></td></tr>)}</tbody></table></div> : <EmptyMessage title="No invoices listed" description="Invoices associated with this account will appear here." />}</SectionCard>
    </>}
  </Screen>;
}

type SettingsForm = {
  businessName: string; ownerName: string; preferredLanguages: string; defaultCreditDays: string;
  reminderCadenceDays: string; maxAllowedTone: string; workingHoursStart: string;
  workingHoursEnd: string; quietHoursEnabled: boolean; cooldownHours: string; requireOwnerApproval: boolean;
};
const settingsDefaults: SettingsForm = { businessName: "", ownerName: "", preferredLanguages: "en, hi, pa", defaultCreditDays: "30", reminderCadenceDays: "3, 7, 14", maxAllowedTone: "POLITE_FIRM", workingHoursStart: "10:00", workingHoursEnd: "18:00", quietHoursEnabled: true, cooldownHours: "24", requireOwnerApproval: true };

export function SettingsPage() {
  const { toast } = useFeedback();
  const resource = useApiResource<{ organisation: AnyRecord }>("/api/onboarding");
  const [form, setForm] = useState<SettingsForm>(settingsDefaults);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settings = obj(resource.data?.organisation?.settings);
  const settingsId = str(settings.id, "");
  useEffect(() => {
    if (!resource.data) return;
    const org = obj(resource.data.organisation);
    const parseList = (value: unknown, fallback: string) => { try { const parsed = typeof value === "string" ? JSON.parse(value) : value; return Array.isArray(parsed) ? parsed.join(", ") : fallback; } catch { return fallback; } };
    setForm({
      businessName: str(org.name, ""), ownerName: str(settings.ownerName, ""),
      preferredLanguages: parseList(settings.preferredLanguages, settingsDefaults.preferredLanguages),
      defaultCreditDays: String(settings.defaultCreditDays ?? 30),
      reminderCadenceDays: parseList(settings.reminderCadenceDays, settingsDefaults.reminderCadenceDays),
      maxAllowedTone: str(settings.maxAllowedTone, settingsDefaults.maxAllowedTone),
      workingHoursStart: str(settings.workingHoursStart, settingsDefaults.workingHoursStart),
      workingHoursEnd: str(settings.workingHoursEnd, settingsDefaults.workingHoursEnd),
      quietHoursEnabled: Boolean(settings.quietHoursEnabled ?? true), cooldownHours: String(settings.cooldownHours ?? 24),
      requireOwnerApproval: Boolean(settings.requireOwnerApproval ?? true),
    });
  }, [resource.data, settingsId]);
  const set = <K extends keyof SettingsForm>(key: K, value: SettingsForm[K]) => setForm((current) => ({ ...current, [key]: value }));
  const save = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setError(null);
    try {
      await post("/api/onboarding", {
        ...form,
        preferredLanguages: form.preferredLanguages.split(",").map((x) => x.trim()).filter(Boolean),
        reminderCadenceDays: form.reminderCadenceDays.split(",").map((x) => Number(x.trim())).filter(Number.isFinite),
        defaultCreditDays: Number(form.defaultCreditDays), cooldownHours: Number(form.cooldownHours),
      });
      toast({ title: "Workspace policies saved", description: "Existing policy-bound approvals may need a fresh review after changes.", variant: "success" }); await resource.reload();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save settings."); }
    finally { setSaving(false); }
  };
  return <Screen eyebrow="WORKSPACE SETTINGS" title="Business and relationship policies" description="Configure the existing collection cadence, tone ceiling, local hours and owner-approval requirements.">
    <ActionError error={error ?? resource.error} retry={() => void resource.reload()} />
    <SectionCard title="Organisation profile" description="Changes are recorded through the onboarding policy endpoint."><form className="space-y-5" onSubmit={(event) => void save(event)}><div className="grid gap-4 sm:grid-cols-2"><label className="form-field"><span>Business name</span><Input required minLength={2} value={form.businessName} onChange={(event) => set("businessName", event.target.value)} /></label><label className="form-field"><span>Owner name</span><Input required minLength={2} value={form.ownerName} onChange={(event) => set("ownerName", event.target.value)} /></label><label className="form-field"><span>Preferred languages (comma separated)</span><Input value={form.preferredLanguages} onChange={(event) => set("preferredLanguages", event.target.value)} placeholder="en, hi, pa" /></label><label className="form-field"><span>Default credit days</span><Input required type="number" min="1" max="180" value={form.defaultCreditDays} onChange={(event) => set("defaultCreditDays", event.target.value)} /></label><label className="form-field"><span>Reminder cadence days</span><Input value={form.reminderCadenceDays} onChange={(event) => set("reminderCadenceDays", event.target.value)} placeholder="3, 7, 14" /></label><label className="form-field"><span>Maximum permitted tone</span><Select value={form.maxAllowedTone} onChange={(event) => set("maxAllowedTone", event.target.value)}><option value="GENTLE">Gentle</option><option value="POLITE_FIRM">Polite firm</option><option value="FIRM">Firm</option></Select></label><label className="form-field"><span>Working hours start (IST)</span><Input required pattern="\d{2}:\d{2}" value={form.workingHoursStart} onChange={(event) => set("workingHoursStart", event.target.value)} /></label><label className="form-field"><span>Working hours end (IST)</span><Input required pattern="\d{2}:\d{2}" value={form.workingHoursEnd} onChange={(event) => set("workingHoursEnd", event.target.value)} /></label><label className="form-field"><span>Cooldown between contacts (hours)</span><Input required type="number" min="1" max="336" value={form.cooldownHours} onChange={(event) => set("cooldownHours", event.target.value)} /></label></div><div className="grid gap-3 sm:grid-cols-2"><label className="toggle-row"><span><b>Quiet hours enabled</b><small>Apply the configured IST working window.</small></span><input type="checkbox" checked={form.quietHoursEnabled} onChange={(event) => set("quietHoursEnabled", event.target.checked)} /></label><label className="toggle-row"><span><b>Require owner approval</b><small>Gate formal communications behind review.</small></span><input type="checkbox" checked={form.requireOwnerApproval} onChange={(event) => set("requireOwnerApproval", event.target.checked)} /></label></div><Button type="submit" disabled={saving || resource.loading}><Check className="h-4 w-4" />{saving ? "Saving…" : "Save workspace policies"}</Button></form></SectionCard>
    <div className="mt-5 rounded-xl border border-sky-200 bg-sky-50 p-4 text-xs leading-5 text-sky-900"><ShieldAlert className="mr-2 inline h-4 w-4" />Retailer-specific opt-outs, formal reminder blocks, channel permissions and maximum tones are managed on each retailer profile.</div>
  </Screen>;
}

export function AnalyticsPage() {
  const resource = useApiResource<AnyRecord>("/api/analytics");
  const [error, setError] = useState<string | null>(null);
  const kpis = obj(resource.data?.kpis);
  const exportCsv = async () => {
    setError(null);
    try { const response = await fetch("/api/analytics/export.csv", { headers: getAuthHeaders() }); if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(str(body.error, `Export failed (${response.status}).`)); } const blob = await response.blob(); const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = "collectwise-receivables-report.csv"; anchor.click(); URL.revokeObjectURL(url); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Report download failed."); }
  };
  const behaviour = arr(resource.data?.retailerBehaviour);
  return <Screen eyebrow="ANALYTICS & REPORTS" title="Portfolio performance" description="Review promise fulfilment, disputes, relationship protection and account behaviour from the live workspace." action={<Button variant="outline" onClick={() => void exportCsv()}><ArrowDownToLine className="h-4 w-4" />Export CSV</Button>}>
    <ActionError error={error ?? resource.error} retry={() => void resource.reload()} />
    <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><MetricCard label="Promise fulfilment" value={`${numberValue(kpis.promiseFulfilmentRate)}%`} note={`${numberValue(kpis.fulfilledPromises)} of ${numberValue(kpis.totalPromises)} promises`} tone="emerald" /><MetricCard label="Open disputes" value={String(numberValue(kpis.openDisputes))} tone="amber" /><MetricCard label="Sent reminders" value={String(numberValue(kpis.sentReminders))} /><MetricCard label="Relationship protection events" value={String(numberValue(kpis.relationshipProtectionEvents))} tone="slate" /></div>
    <div className="grid gap-5 xl:grid-cols-[.7fr_1.3fr]"><SectionCard title="Recommendation acceptance" description="Share of decided recommendations accepted or executed."><div className="py-4 text-center"><p className="text-5xl font-bold tracking-tight text-emerald-800">{numberValue(kpis.recommendationAcceptanceRate)}<span className="text-2xl">%</span></p><p className="mt-2 text-xs text-slate-500">DSO: {str(obj(resource.data?.dso).label, "Not calculated")}</p><p className="mt-3 text-[10px] leading-5 text-slate-400">{str(obj(resource.data?.dso).note)}</p></div></SectionCard>
      <SectionCard title="Retailer behaviour" description="Live account balances and explainable digital twin signals.">{resource.loading ? <LoadingPanel /> : behaviour.length ? <div className="overflow-x-auto"><table className="data-table"><thead><tr><th>Retailer</th><th>Recorded</th><th>Verified</th><th>Days overdue</th><th>Priority</th><th>Reliability</th><th>Sensitivity</th></tr></thead><tbody>{behaviour.map((row, index) => <tr key={str(row.code, String(index))}><td className="font-semibold">{str(row.name)}</td><td>{money(numberValue(row.recordedPaise))}</td><td>{money(numberValue(row.verifiedPaise))}</td><td>{numberValue(row.daysPastDue)}</td><td>{numberValue(row.priority)}/100</td><td>{numberValue(row.reliability)}/100</td><td>{numberValue(row.sensitivity)}/100</td></tr>)}</tbody></table></div> : <EmptyMessage title="No analytics yet" description="Account behaviour will appear after the database is available." />}</SectionCard>
    </div>
    {arr(obj(resource.data?.forecast).weeks).length > 0 && <SectionCard title="Four-week forecast" description="Forecast combines current verified balances with eligible promises." className="mt-5"><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{arr(obj(resource.data?.forecast).weeks).map((week, index) => <div key={index} className="rounded-lg bg-slate-50 p-3"><p className="text-xs font-semibold text-slate-800">{str(week.label, `Week ${index + 1}`)}</p><p className="mt-2 text-sm font-bold text-emerald-800">{money(numberValue(week.expectedPaise))}</p><p className="text-[10px] text-slate-400">{money(numberValue(week.conservativePaise))}–{money(numberValue(week.optimisticPaise))}</p></div>)}</div></SectionCard>}
  </Screen>;
}

export function AuditPage() {
  const resource = useApiResource<AnyRecord>("/api/audit");
  const audit = arr(resource.data?.auditLogs ?? resource.data?.logs ?? resource.data?.audit);
  const violations = arr(resource.data?.policyViolations ?? resource.data?.violations);
  return <Screen eyebrow="AUDIT & ACTIVITY" title="A record of important decisions" description="Review approvals, policy protections, ledger updates and account activity from the existing audit endpoint." action={<Button variant="outline" onClick={() => void resource.reload()}><RefreshCw className="h-4 w-4" />Refresh</Button>}>
    <ActionError error={resource.error} retry={() => void resource.reload()} />
    <div className="mb-5 grid gap-4 sm:grid-cols-2"><MetricCard label="Audit events" value={String(audit.length)} /><MetricCard label="Policy protections" value={String(violations.length)} tone="amber" /></div>
    <div className="grid gap-5 xl:grid-cols-2"><SectionCard title="Audit events" description="Newest records first.">{resource.loading ? <LoadingPanel /> : audit.length ? <div className="space-y-2">{audit.map((item, index) => <div key={str(item.id, String(index))} className="rounded-lg border border-slate-100 p-3"><div className="flex flex-wrap justify-between gap-2"><div className="flex items-center gap-2"><StatusBadge value={str(item.action)} /><StatusBadge value={str(item.result)} /></div><span className="text-[10px] text-slate-400">{when(item.createdAt)}</span></div><p className="mt-2 text-xs leading-5 text-slate-700">{str(item.reason)}</p><p className="mt-1 text-[10px] text-slate-400">{str(item.actorRole)} · {str(item.entityType)} {str(item.entityId, "")}</p></div>)}</div> : <EmptyMessage title="No audit events" description="Important account, approval and policy events will appear here." />}</SectionCard>
      <SectionCard title="Policy protection events" description="Events are shown separately from ordinary account changes.">{resource.loading ? <LoadingPanel /> : violations.length ? <div className="space-y-2">{violations.map((item, index) => <div key={str(item.id, String(index))} className="rounded-lg border border-amber-100 bg-amber-50/50 p-3"><div className="flex flex-wrap justify-between gap-2"><div className="flex items-center gap-2"><ShieldAlert className="h-3.5 w-3.5 text-amber-700" /><span className="text-xs font-semibold text-amber-900">{str(item.ruleCode)}</span><StatusBadge value={str(item.severity)} /></div><span className="text-[10px] text-slate-400">{when(item.createdAt)}</span></div><p className="mt-2 text-xs leading-5 text-slate-700">{str(item.reason)}</p><p className="mt-1 text-[10px] text-slate-400">{str(item.attemptedAction)} · actor {str(item.actor)}</p></div>)}</div> : <EmptyMessage title="No policy events" description="Blocked or protected actions will be logged here." />}</SectionCard>
    </div>
  </Screen>;
}
