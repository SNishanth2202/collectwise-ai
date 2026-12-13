import { useEffect, useMemo, useState } from "react";
import { Building2, Check, Search, Shield, UserRound, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { Button, Input, Select, Textarea } from "@/components/ui";
import {
  ErrorPanel,
  LoadingPanel,
  MetricCard,
  money,
  PageHeading,
  SectionCard,
  StatusBadge,
  TruthSummary,
  TwinSummary,
  useApiResource,
} from "./shared";

interface RetailerRow {
  id: string;
  code: string;
  name: string;
  ownerName: string;
  area: string;
  scenarioTag: string | null;
  status: string;
  preferredLanguage: string;
  formalRemindersBlocked: boolean;
  optOut: boolean;
  maxPermittedTone: string;
  allowedChannels: string[];
  restrictions: string[];
  contactStatus: string;
  primaryPhone: string | null;
  truth: TruthSummary;
  twin: TwinSummary;
  latestSalesmanNote: string | null;
}

interface RetailerDetail {
  profile: {
    retailer: {
      id: string;
      code: string;
      name: string;
      ownerName: string;
      area: string;
      address: string | null;
      status: string;
      preferredLanguage: string;
      preferredContactTime: string;
      formalRemindersBlocked: boolean;
      optOut: boolean;
      maxPermittedTone: string;
      creditTermsDays: number;
      restrictions: string;
      invoices: Array<{
        id: string;
        invoiceNumber: string;
        issueDate: string;
        dueDate: string;
        totalAmountPaise: number;
        paidAmountPaise: number;
        creditedPaise: number;
        disputedPaise: number;
        status: string;
        daysPastDue: number;
      }>;
      relationshipProfile: { relationshipType: string; ownerNotes: string | null } | null;
    };
    primaryContact: { name: string; phone: string; role: string; verificationStatus: string } | null;
    truth: TruthSummary;
    twin: TwinSummary;
    allowedChannels: string[];
    restrictions: string[];
  };
}

export function RetailersPage() {
  const [search, setSearch] = useState("");
  const query = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : "";
  const list = useApiResource<{ retailers: RetailerRow[] }>(`/api/retailers${query}`);
  const retailers = list.data?.retailers ?? [];
  const [selectedId, setSelectedId] = useState("");
  useEffect(() => {
    if (!selectedId && retailers[0]) setSelectedId(retailers[0].id);
    if (selectedId && !retailers.some((retailer) => retailer.id === selectedId)) {
      setSelectedId(retailers[0]?.id ?? "");
    }
  }, [retailers, selectedId]);

  const [detail, setDetail] = useState<RetailerDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [savingContact, setSavingContact] = useState(false);
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [verifyNow, setVerifyNow] = useState(false);

  const loadDetail = async (id: string) => {
    if (!id) return;
    setDetailLoading(true);
    setDetailError(null);
    try {
      const response = await apiFetch<RetailerDetail>(`/api/retailers/${encodeURIComponent(id)}`);
      setDetail(response);
      setContactName(response.profile.primaryContact?.name ?? "");
      setContactPhone(response.profile.primaryContact?.phone ?? "");
    } catch (error) {
      setDetailError(error instanceof Error ? error.message : "Could not load the retailer profile.");
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
    else setDetail(null);
    // loadDetail is intentionally tied only to the selected record.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const selected = useMemo(() => retailers.find((retailer) => retailer.id === selectedId) ?? null, [retailers, selectedId]);
  const profile = detail?.profile;

  const savePolicy = async () => {
    if (!profile) return;
    setSavingPolicy(true);
    setNotice(null);
    try {
      await apiFetch(`/api/retailers/${profile.retailer.id}/policy`, {
        method: "PATCH",
        body: JSON.stringify({
          formalRemindersBlocked: profile.retailer.formalRemindersBlocked,
          optOut: profile.retailer.optOut,
          maxPermittedTone: profile.retailer.maxPermittedTone,
          creditTermsDays: profile.retailer.creditTermsDays,
          preferredLanguage: profile.retailer.preferredLanguage,
          allowedChannels: profile.allowedChannels,
          restrictions: profile.restrictions,
        }),
      });
      setNotice("Relationship policy saved. Any stale approvals were invalidated by the server.");
      await Promise.all([list.reload(), loadDetail(profile.retailer.id)]);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not save the relationship policy.");
    } finally {
      setSavingPolicy(false);
    }
  };

  const saveContact = async () => {
    if (!profile) return;
    setSavingContact(true);
    setNotice(null);
    try {
      await apiFetch(`/api/retailers/${profile.retailer.id}/contact`, {
        method: "POST",
        body: JSON.stringify({ name: contactName, phone: contactPhone, role: "OWNER", verifyNow }),
      });
      setNotice(verifyNow ? "Contact saved as verified." : "Contact saved and marked unverified until field confirmation.");
      await Promise.all([list.reload(), loadDetail(profile.retailer.id)]);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not save the contact.");
    } finally {
      setSavingContact(false);
    }
  };

  const updatePolicyField = (field: "formalRemindersBlocked" | "optOut" | "maxPermittedTone" | "creditTermsDays" | "preferredLanguage", value: boolean | number | string) => {
    if (!profile) return;
    setDetail({
      ...detail!,
      profile: {
        ...profile,
        retailer: { ...profile.retailer, [field]: value },
      },
    });
  };

  return (
    <>
      <PageHeading eyebrow="Customer intelligence" title="Retailer management" description="Review each account's ledger truth, relationship digital twin, contact status, and communication policy." />
      {list.error && <div className="mb-4"><ErrorPanel message={list.error} onRetry={() => void list.reload()} /></div>}
      {notice && <div role="status" className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">{notice}</div>}
      {list.loading && !list.data ? <LoadingPanel /> : (
        <div className="grid gap-4 xl:grid-cols-[minmax(250px,0.75fr)_minmax(0,1.8fr)]">
          <SectionCard title={`Tracked retailers${list.data ? ` · ${retailers.length}` : ""}`} description="Search by name, code, or scenario tag.">
            <label className="relative mb-4 block">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search retailers" className="pl-9" />
            </label>
            <div className="max-h-[720px] space-y-2 overflow-auto pr-1">
              {retailers.map((retailer) => (
                <button key={retailer.id} onClick={() => setSelectedId(retailer.id)} className={`w-full rounded-xl border p-3 text-left transition ${selectedId === retailer.id ? "border-emerald-300 bg-emerald-50/70" : "border-slate-100 hover:border-slate-200 hover:bg-slate-50"}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-900">{retailer.name}</p><p className="mt-1 text-xs text-slate-500">{retailer.code} · {retailer.area}</p></div>
                    <StatusBadge value={retailer.status} />
                  </div>
                  <div className="mt-3 flex items-center justify-between text-xs">
                    <span className="text-slate-500">Verified recoverable</span><span className="font-semibold text-slate-800">{money(retailer.truth.verifiedRecoverablePaise)}</span>
                  </div>
                  <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-400">
                    <span>Priority {retailer.twin.collectionPriority}</span><span>·</span><span>Reliability {retailer.twin.paymentReliability}</span><span>·</span><span>{retailer.contactStatus.toLowerCase()}</span>
                  </div>
                  {retailer.formalRemindersBlocked && <p className="mt-2 flex items-center gap-1 text-[11px] font-medium text-rose-700"><Shield className="h-3 w-3" />Formal reminders blocked</p>}
                </button>
              ))}
              {!list.loading && !retailers.length && <p className="py-7 text-center text-sm text-slate-500">No retailer records match this search.</p>}
            </div>
          </SectionCard>

          <div className="space-y-4">
            {!selected && !list.loading && <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">Select a retailer to inspect its profile.</div>}
            {detailLoading && <LoadingPanel label="Loading retailer profile…" />}
            {detailError && <ErrorPanel message={detailError} onRetry={() => selectedId && void loadDetail(selectedId)} />}
            {profile && selected && (
              <>
                <SectionCard title={profile.retailer.name} description={`${profile.retailer.code} · ${profile.retailer.ownerName} · ${profile.retailer.area}`} action={<StatusBadge value={profile.retailer.status} />}>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <MetricCard label="Recorded ledger" value={money(profile.truth.recordedLedgerBalancePaise)} />
                    <MetricCard label="Verified recoverable" value={money(profile.truth.verifiedRecoverablePaise)} tone="emerald" />
                    <MetricCard label="Disputed" value={money(profile.truth.disputedAmountPaise)} tone={profile.truth.disputedAmountPaise ? "amber" : "slate"} />
                    <MetricCard label="Days past due" value={String(profile.truth.maxDaysPastDue)} note={profile.truth.ageingBucket.replace(/_/g, "–")} />
                  </div>
                  <div className="mt-5 grid gap-4 lg:grid-cols-2">
                    <div className="rounded-xl bg-slate-50 p-4">
                      <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500"><Building2 className="h-3.5 w-3.5" />Primary contact</p>
                      <p className="mt-3 text-sm font-semibold text-slate-900">{profile.primaryContact?.name ?? "No primary contact"}</p>
                      <p className="mt-1 text-sm text-slate-600">{profile.primaryContact?.phone ?? "Add a contact before outreach."}</p>
                      <div className="mt-2 flex items-center gap-2"><StatusBadge value={profile.primaryContact?.verificationStatus ?? "UNVERIFIED"} /><span className="text-xs text-slate-500">Preferred time: {profile.retailer.preferredContactTime}</span></div>
                    </div>
                    <div className="rounded-xl bg-slate-50 p-4">
                      <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500"><UserRound className="h-3.5 w-3.5" />Relationship digital twin</p>
                      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                        <Score label="Collection priority" value={profile.twin.collectionPriority} />
                        <Score label="Payment reliability" value={profile.twin.paymentReliability} />
                        <Score label="Sensitivity" value={profile.twin.relationshipSensitivity} />
                      </div>
                      <p className="mt-3 text-xs leading-5 text-slate-500">{profile.twin.factorBreakdown.priority} · {profile.twin.factorBreakdown.reliability}</p>
                    </div>
                  </div>
                </SectionCard>

                <div className="grid gap-4 lg:grid-cols-2">
                  <SectionCard title="Relationship Protection Firewall" description="These settings are enforced server-side before an action can be sent or approved.">
                    <div className="space-y-3">
                      <label className="flex items-start gap-3 rounded-lg border border-slate-100 p-3"><input type="checkbox" className="mt-1 accent-emerald-700" checked={profile.retailer.formalRemindersBlocked} onChange={(event) => updatePolicyField("formalRemindersBlocked", event.target.checked)} /><span><span className="block text-sm font-medium text-slate-800">Block formal reminders</span><span className="mt-1 block text-xs text-slate-500">Restrict automated formal outreach to private owner channels.</span></span></label>
                      <label className="flex items-start gap-3 rounded-lg border border-slate-100 p-3"><input type="checkbox" className="mt-1 accent-emerald-700" checked={profile.retailer.optOut} onChange={(event) => updatePolicyField("optOut", event.target.checked)} /><span><span className="block text-sm font-medium text-slate-800">Opted out of automated contact</span><span className="mt-1 block text-xs text-slate-500">The owner can still use explicitly permitted private channels.</span></span></label>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="text-xs font-medium text-slate-600">Maximum tone<Select className="mt-1 w-full" value={profile.retailer.maxPermittedTone} onChange={(event) => updatePolicyField("maxPermittedTone", event.target.value)}><option value="NONE">None</option><option value="GENTLE">Gentle</option><option value="POLITE_FIRM">Polite firm</option><option value="FIRM">Firm</option></Select></label>
                        <label className="text-xs font-medium text-slate-600">Credit terms (days)<Input className="mt-1" type="number" min={0} max={90} value={profile.retailer.creditTermsDays} onChange={(event) => updatePolicyField("creditTermsDays", Number(event.target.value))} /></label>
                      </div>
                      {profile.restrictions.length > 0 && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">{profile.restrictions.map((restriction) => <p key={restriction}>{restriction}</p>)}</div>}
                      <Button onClick={() => void savePolicy()} disabled={savingPolicy}>{savingPolicy ? "Saving…" : "Save policy"}</Button>
                    </div>
                  </SectionCard>

                  <SectionCard title="Contact verification" description="Record a changed number and keep it unverified until a field check is complete.">
                    <div className="space-y-3">
                      <label className="block text-xs font-medium text-slate-600">Contact name<Input className="mt-1" value={contactName} onChange={(event) => setContactName(event.target.value)} placeholder="Primary contact" /></label>
                      <label className="block text-xs font-medium text-slate-600">Phone number<Input className="mt-1" value={contactPhone} onChange={(event) => setContactPhone(event.target.value)} placeholder="+91…" inputMode="tel" /></label>
                      <label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={verifyNow} onChange={(event) => setVerifyNow(event.target.checked)} className="accent-emerald-700" />I verified this number in person</label>
                      <Button variant="outline" onClick={() => void saveContact()} disabled={savingContact || !contactName.trim() || !contactPhone.trim()}>{savingContact ? "Saving…" : "Save contact"}</Button>
                    </div>
                  </SectionCard>
                </div>

                <SectionCard title="Invoice ledger" description="Invoice amounts and statuses from the current financial records.">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[720px] text-left text-xs">
                      <thead><tr className="border-b border-slate-100 text-[10px] uppercase tracking-wide text-slate-400"><th className="pb-3 pr-3 font-medium">Invoice</th><th className="pb-3 pr-3 font-medium">Due date</th><th className="pb-3 pr-3 font-medium">Total</th><th className="pb-3 pr-3 font-medium">Paid</th><th className="pb-3 pr-3 font-medium">Disputed</th><th className="pb-3 font-medium">Status</th></tr></thead>
                      <tbody>{profile.retailer.invoices.map((invoice) => <tr key={invoice.id} className="border-b border-slate-50 last:border-0"><td className="py-3 pr-3 font-semibold text-slate-800">{invoice.invoiceNumber}</td><td className="py-3 pr-3 text-slate-500">{new Date(invoice.dueDate).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</td><td className="py-3 pr-3 text-slate-700">{money(invoice.totalAmountPaise)}</td><td className="py-3 pr-3 text-slate-700">{money(invoice.paidAmountPaise)}</td><td className="py-3 pr-3 text-slate-700">{money(invoice.disputedPaise)}</td><td className="py-3"><StatusBadge value={invoice.status} /></td></tr>)}</tbody>
                    </table>
                    {!profile.retailer.invoices.length && <p className="py-6 text-center text-sm text-slate-500">No invoices found for this retailer.</p>}
                  </div>
                </SectionCard>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function Score({ label, value }: { label: string; value: number }) {
  return <div className="rounded-lg bg-white p-2"><p className="text-lg font-bold tabular-nums text-slate-900">{value}</p><p className="mt-0.5 text-[10px] leading-4 text-slate-500">{label}</p></div>;
}
