import { useCallback, useEffect, useState } from "react";
import { AlertCircle, LoaderCircle, RefreshCw } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { formatINR, formatIST } from "@/lib/utils";
import { Badge, Button, Card, CardContent } from "@/components/ui";

export interface TruthSummary {
  recordedLedgerBalancePaise: number;
  overdueBalancePaise: number;
  verifiedRecoverablePaise: number;
  disputedAmountPaise: number;
  unallocatedPaymentPaise: number;
  unknownUncertainPaise: number;
  maxDaysPastDue: number;
  ageingBucket: string;
  hasUncertainBalance: boolean;
  contradictions: Array<{ code: string; severity: string; title: string; detail: string }>;
}

export interface TwinSummary {
  collectionPriority: number;
  paymentReliability: number;
  relationshipSensitivity: number;
  contactConfidence: number;
  dataConfidence: number;
  commercialImportance: number;
  recommendedMaxTone: string;
  factorBreakdown: Record<string, string>;
  disclaimer: string;
}

export interface Retailer {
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

export interface ApiState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

export function useApiResource<T>(path: string): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await apiFetch<T>(path));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load this section.");
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, loading, error, reload };
}

export function PageHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-emerald-700">{eyebrow}</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">{title}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">{description}</p>
      </div>
      {action}
    </div>
  );
}

export function LoadingPanel({ label = "Loading live account data…" }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-7 text-sm text-slate-500 shadow-sm">
      <LoaderCircle className="h-4 w-4 animate-spin text-emerald-700" />
      {label}
    </div>
  );
}

export function ErrorPanel({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800">
      <span className="flex items-center gap-2"><AlertCircle className="h-4 w-4 shrink-0" />{message}</span>
      {onRetry && <Button variant="outline" size="sm" onClick={onRetry}><RefreshCw className="h-3.5 w-3.5" />Retry</Button>}
    </div>
  );
}

export function MetricCard({
  label,
  value,
  note,
  tone = "slate",
}: {
  label: string;
  value: string;
  note?: string;
  tone?: "emerald" | "amber" | "red" | "slate";
}) {
  const accent = {
    emerald: "before:bg-emerald-500",
    amber: "before:bg-amber-400",
    red: "before:bg-rose-500",
    slate: "before:bg-slate-300",
  }[tone];
  return (
    <Card className={`relative overflow-hidden before:absolute before:inset-y-0 before:left-0 before:w-1 ${accent}`}>
      <CardContent className="p-5">
        <p className="text-xs font-medium text-slate-500">{label}</p>
        <p className="mt-2 text-2xl font-bold tracking-tight text-slate-950 tabular-nums">{value}</p>
        {note && <p className="mt-1 text-xs text-slate-400">{note}</p>}
      </CardContent>
    </Card>
  );
}

export function StatusBadge({ value }: { value: string }) {
  const tone = /VERIFIED|APPROVED|EXECUTED|FULFILLED|ACTIVE|COMPLETED|RESOLVED/i.test(value)
    ? "emerald"
    : /BLOCK|DISPUT|BROKEN|INVALID|FAILED|REJECTED|CLOSED/i.test(value)
    ? "red"
    : /PENDING|UNALLOCATED|UNVERIFIED|OPEN|WAITING|CLAIMED/i.test(value)
    ? "amber"
    : "slate";
  return <Badge tone={tone}>{value.replace(/_/g, " ")}</Badge>;
}

export function SectionCard({
  title,
  description,
  children,
  action,
  className = "",
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={className}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          {description && <p className="mt-1 text-xs text-slate-500">{description}</p>}
        </div>
        {action}
      </div>
      <CardContent className="p-5">{children}</CardContent>
    </Card>
  );
}

export function EmptyMessage({ title, description }: { title: string; description: string }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-5 py-8 text-center">
      <p className="text-sm font-semibold text-slate-700">{title}</p>
      <p className="mx-auto mt-1 max-w-lg text-xs leading-5 text-slate-500">{description}</p>
    </div>
  );
}

export function money(paise: number | null | undefined) {
  return formatINR(Number.isFinite(paise) ? Number(paise) : 0);
}

export function dateLabel(value: string | Date | null | undefined, includeTime = false) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : formatIST(date, includeTime);
}

export function stringValue(value: unknown, fallback = "—") {
  return typeof value === "string" && value.length ? value : fallback;
}

export function numberValue(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function listValue<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}
