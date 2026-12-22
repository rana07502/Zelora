import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
} from 'firebase/firestore';
import {
  ArrowRight,
  BarChart3,
  Calendar,
  RefreshCw,
  TrendingUp,
  UserCheck,
} from 'lucide-react';
import { formatMoneyFromUsdCents } from '../lib/currency';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { CurrencyCode, OrderRecord } from '../types/marketplace';
import { useMarketplaceAuth } from './FirebaseProvider';

interface OverviewViewProps {
  currency: CurrencyCode;
  onOpenShop: () => void;
  onOpenOrders: () => void;
}

type ChartMetric = 'revenue' | 'orders';
type ChartStyle = 'bar' | 'line';
type DayRange = 7 | 14 | 30;
type MonthRange = 6 | 12;

interface SalesBucket {
  key: string;
  label: string;
  fullLabel: string;
  revenueUsdCents: number;
  orderCount: number;
}

function getOrderDate(ts: unknown): Date | null {
  if (!ts) return null;
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts) {
    const fn = (ts as { toDate?: () => Date }).toDate;
    if (typeof fn === 'function') {
      const d = fn.call(ts);
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }
  if (typeof ts === 'object' && ts !== null && 'seconds' in ts) {
    const sec = Number((ts as { seconds: number }).seconds);
    if (Number.isFinite(sec) && sec > 0) {
      return new Date(sec * 1000);
    }
  }
  if (typeof ts === 'string' || typeof ts === 'number') {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function toDayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toMonthKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function formatCompactMoney(usdCents: number, currency: CurrencyCode): string {
  if (usdCents === 0) return formatMoneyFromUsdCents(0, currency);
  return formatMoneyFromUsdCents(usdCents, currency);
}

interface SalesChartCardProps {
  title: string;
  subtitle: string;
  buckets: SalesBucket[];
  metric: ChartMetric;
  chartStyle: ChartStyle;
  currency: CurrencyCode;
  rangeControls: React.ReactNode;
}

function SalesChartCard({
  title,
  subtitle,
  buckets,
  metric,
  chartStyle,
  currency,
  rangeControls,
}: SalesChartCardProps) {
  const [activeIndex, setActiveIndex] = useState<number>(Math.max(0, buckets.length - 1));

  useEffect(() => {
    setActiveIndex(Math.max(0, buckets.length - 1));
  }, [buckets.length]);

  const safeIndex = Math.min(activeIndex, Math.max(0, buckets.length - 1));
  const activeBucket = buckets[safeIndex];

  const values = buckets.map((b) => (metric === 'revenue' ? b.revenueUsdCents : b.orderCount));
  const rawMax = Math.max(...values, 0);
  const maxVal = rawMax > 0 ? rawMax : metric === 'revenue' ? 10000 : 4;

  const periodTotalRevenue = buckets.reduce((sum, b) => sum + b.revenueUsdCents, 0);
  const periodTotalOrders = buckets.reduce((sum, b) => sum + b.orderCount, 0);

  // SVG coordinate system
  const svgW = 720;
  const svgH = 240;
  const padLeft = 10;
  const padRight = 10;
  const padTop = 18;
  const padBottom = 30;
  const plotW = svgW - padLeft - padRight;
  const plotH = svgH - padTop - padBottom;

  const labelStep = buckets.length > 18 ? 4 : buckets.length > 10 ? 2 : 1;

  const points = buckets.map((b, i) => {
    const val = metric === 'revenue' ? b.revenueUsdCents : b.orderCount;
    const stepW = plotW / Math.max(1, buckets.length);
    const x = padLeft + stepW * i + stepW / 2;
    const y = padTop + plotH - (val / maxVal) * plotH;
    return { x, y, val, stepW };
  });

  const linePath = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');

  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : '';

  const gradId = `sales-grad-${title.replace(/\s+/g, '-').toLowerCase()}`;

  return (
    <div className="bg-[#121933] border border-white/10 rounded-3xl p-5 sm:p-6 space-y-5 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-semibold text-[#F5F3EE]">{title}</h2>
          <p className="text-xs text-[#B8B5AE] mt-0.5">{subtitle}</p>
        </div>
        <div className="shrink-0">{rangeControls}</div>
      </div>

      {/* Selected Period Readout & Period Totals */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[#0B1020] border border-white/10 rounded-2xl">
        <div>
          <p className="text-[11px] uppercase tracking-[0.1em] text-[#86EFAC]">
            {activeBucket ? activeBucket.fullLabel : 'Selected Period'}
          </p>
          <p className="mt-0.5 text-base sm:text-lg font-mono-data font-semibold text-[#F5F3EE] tabular-nums">
            {activeBucket
              ? `${formatMoneyFromUsdCents(activeBucket.revenueUsdCents, currency)} · ${
                  activeBucket.orderCount
                } ${activeBucket.orderCount === 1 ? 'order' : 'orders'}`
              : '—'}
          </p>
        </div>
        <div className="text-left sm:text-right">
          <p className="text-[11px] text-[#B8B5AE]">Window Total</p>
          <p className="mt-0.5 text-xs sm:text-sm font-mono-data text-[#F5F3EE] tabular-nums">
            {formatMoneyFromUsdCents(periodTotalRevenue, currency)} · {periodTotalOrders}{' '}
            {periodTotalOrders === 1 ? 'order' : 'orders'}
          </p>
        </div>
      </div>

      {/* Responsive SVG Chart */}
      <div className="relative w-full">
        <div className="flex items-center justify-between text-[11px] font-mono-data text-[#8E8B84] mb-1 px-1 tabular-nums">
          <span>
            Peak:{' '}
            {metric === 'revenue'
              ? formatCompactMoney(rawMax, currency)
              : `${rawMax} ${rawMax === 1 ? 'order' : 'orders'}`}
          </span>
          <span>Tap or hover bars for exact values</span>
        </div>

        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="w-full h-56 sm:h-64 select-none overflow-visible"
          role="img"
          aria-label={`${title} graph`}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6EE7B7" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#6EE7B7" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Horizontal Hairline Grid */}
          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const y = padTop + plotH * (1 - ratio);
            return (
              <line
                key={ratio}
                x1={padLeft}
                x2={svgW - padRight}
                y1={y}
                y2={y}
                stroke="rgba(255,255,255,0.08)"
                strokeWidth="1"
              />
            );
          })}

          {chartStyle === 'line' && points.length > 0 && (
            <>
              <path d={areaPath} fill={`url(#${gradId})`} />
              <path
                d={linePath}
                fill="none"
                stroke="#6EE7B7"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          )}

          {points.map((pt, i) => {
            const bucket = buckets[i];
            const isSelected = i === safeIndex;
            const barWidth = Math.max(8, Math.min(34, pt.stepW * 0.62));
            const rawBarH = (pt.val / maxVal) * plotH;
            const barH = pt.val > 0 ? Math.max(4, rawBarH) : 2;
            const barY = padTop + plotH - barH;
            const showLabel = i % labelStep === 0 || i === buckets.length - 1;

            return (
              <g
                key={bucket.key}
                className="cursor-pointer"
                onMouseEnter={() => setActiveIndex(i)}
                onClick={() => setActiveIndex(i)}
              >
                {/* Invisible hit zone for effortless Android tap & desktop hover */}
                <rect
                  x={pt.x - pt.stepW / 2}
                  y={padTop}
                  width={pt.stepW}
                  height={plotH + padBottom}
                  fill="transparent"
                />

                {isSelected && (
                  <line
                    x1={pt.x}
                    x2={pt.x}
                    y1={padTop}
                    y2={padTop + plotH}
                    stroke="rgba(134, 239, 172, 0.28)"
                    strokeDasharray="3 3"
                    strokeWidth="1"
                  />
                )}

                {chartStyle === 'bar' ? (
                  <rect
                    x={pt.x - barWidth / 2}
                    y={barY}
                    width={barWidth}
                    height={barH}
                    rx={Math.min(5, barWidth / 2)}
                    fill={
                      pt.val === 0
                        ? 'rgba(255,255,255,0.12)'
                        : isSelected
                          ? '#86EFAC'
                          : '#6EE7B7'
                    }
                    opacity={pt.val === 0 ? 0.65 : isSelected ? 1 : 0.85}
                  />
                ) : (
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={isSelected ? 5.5 : pt.val > 0 ? 3.5 : 2}
                    fill={isSelected ? '#F5F3EE' : '#6EE7B7'}
                    stroke="#0B1020"
                    strokeWidth="1.5"
                  />
                )}

                {showLabel && (
                  <text
                    x={pt.x}
                    y={svgH - 8}
                    textAnchor="middle"
                    fill={isSelected ? '#86EFAC' : '#B8B5AE'}
                    fontSize="10"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {bucket.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export function OverviewView({ currency, onOpenShop, onOpenOrders }: OverviewViewProps) {
  const { authReady, firebaseUser, isAdmin, products, authBusy, authError, signInWithGoogle } =
    useMarketplaceAuth();

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [metric, setMetric] = useState<ChartMetric>('revenue');
  const [chartStyle, setChartStyle] = useState<ChartStyle>('bar');
  const [dayRange, setDayRange] = useState<DayRange>(14);
  const [monthRange, setMonthRange] = useState<MonthRange>(12);

  const loadAnalytics = useCallback(async () => {
    if (!authReady || !firebaseUser || !isAdmin) {
      setOrders([]);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const q = query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(200));
      const snap = await getDocs(q);
      setOrders(
        snap.docs.map((d) => ({
          ...(d.data() as Omit<OrderRecord, 'id'>),
          id: d.id,
        }))
      );
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.LIST, 'orders');
      } catch {
        // Logged with diagnostic context
      }
      setLoadError('Unable to load sales history right now. Please try refreshing.');
    } finally {
      setLoading(false);
    }
  }, [authReady, firebaseUser, isAdmin]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const activeOrders = useMemo(
    () => orders.filter((o) => o.status !== 'cancelled'),
    [orders]
  );

  // Build Daily Buckets (last N calendar days ending today)
  const dailyBuckets = useMemo<SalesBucket[]>(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const map = new Map<string, { revenueUsdCents: number; orderCount: number }>();
    for (const order of activeOrders) {
      const dt = getOrderDate(order.createdAt);
      if (!dt) continue;
      const key = toDayKey(dt);
      const prev = map.get(key) || { revenueUsdCents: 0, orderCount: 0 };
      map.set(key, {
        revenueUsdCents: prev.revenueUsdCents + (order.totalUsdCents || 0),
        orderCount: prev.orderCount + 1,
      });
    }

    const buckets: SalesBucket[] = [];
    for (let offset = dayRange - 1; offset >= 0; offset -= 1) {
      const d = new Date(today);
      d.setDate(today.getDate() - offset);
      const key = toDayKey(d);
      const stats = map.get(key) || { revenueUsdCents: 0, orderCount: 0 };
      buckets.push({
        key,
        label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        fullLabel: d.toLocaleDateString('en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        }),
        revenueUsdCents: stats.revenueUsdCents,
        orderCount: stats.orderCount,
      });
    }
    return buckets;
  }, [activeOrders, dayRange]);

  // Build Monthly Buckets (last N calendar months ending this month)
  const monthlyBuckets = useMemo<SalesBucket[]>(() => {
    const now = new Date();
    const map = new Map<string, { revenueUsdCents: number; orderCount: number }>();
    for (const order of activeOrders) {
      const dt = getOrderDate(order.createdAt);
      if (!dt) continue;
      const key = toMonthKey(dt);
      const prev = map.get(key) || { revenueUsdCents: 0, orderCount: 0 };
      map.set(key, {
        revenueUsdCents: prev.revenueUsdCents + (order.totalUsdCents || 0),
        orderCount: prev.orderCount + 1,
      });
    }

    const buckets: SalesBucket[] = [];
    for (let offset = monthRange - 1; offset >= 0; offset -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - offset, 1);
      const key = toMonthKey(d);
      const stats = map.get(key) || { revenueUsdCents: 0, orderCount: 0 };
      buckets.push({
        key,
        label: d.toLocaleDateString('en-US', { month: 'short' }),
        fullLabel: d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
        revenueUsdCents: stats.revenueUsdCents,
        orderCount: stats.orderCount,
      });
    }
    return buckets;
  }, [activeOrders, monthRange]);

  const kpis = useMemo(() => {
    const todayKey = toDayKey(new Date());
    const currentMonthKey = toMonthKey(new Date());
    const thirtyDaysAgo = Date.now() - 30 * 86400000;

    let todaySalesCents = 0;
    let todayOrders = 0;
    let monthSalesCents = 0;
    let monthOrders = 0;
    let last30DaysCents = 0;
    let last30DaysOrders = 0;
    let totalSalesCents = 0;

    for (const order of activeOrders) {
      const amount = order.totalUsdCents || 0;
      totalSalesCents += amount;
      const dt = getOrderDate(order.createdAt);
      if (!dt) continue;
      if (toDayKey(dt) === todayKey) {
        todaySalesCents += amount;
        todayOrders += 1;
      }
      if (toMonthKey(dt) === currentMonthKey) {
        monthSalesCents += amount;
        monthOrders += 1;
      }
      if (dt.getTime() >= thirtyDaysAgo) {
        last30DaysCents += amount;
        last30DaysOrders += 1;
      }
    }

    const avgOrderCents =
      activeOrders.length > 0 ? Math.round(totalSalesCents / activeOrders.length) : 0;

    return {
      todaySalesCents,
      todayOrders,
      monthSalesCents,
      monthOrders,
      last30DaysCents,
      last30DaysOrders,
      totalSalesCents,
      avgOrderCents,
    };
  }, [activeOrders]);

  const topItems = useMemo(() => {
    const agg = new Map<
      string,
      { title: string; units: number; revenueUsdCents: number }
    >();
    for (const order of activeOrders) {
      for (const item of order.items) {
        const key = item.productId || item.title;
        const prev = agg.get(key) || { title: item.title, units: 0, revenueUsdCents: 0 };
        agg.set(key, {
          title: item.title,
          units: prev.units + item.quantity,
          revenueUsdCents: prev.revenueUsdCents + item.unitPriceUsdCents * item.quantity,
        });
      }
    }
    return Array.from(agg.values())
      .sort((a, b) => b.revenueUsdCents - a.revenueUsdCents)
      .slice(0, 6);
  }, [activeOrders]);

  if (!firebaseUser) {
    return (
      <section className="max-w-3xl mx-auto px-5 sm:px-6 py-16">
        <div className="bg-[#121933] border border-white/10 rounded-3xl p-8 md:p-10 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
          <BarChart3 className="w-7 h-7 text-[#86EFAC]" />
          <h1 className="mt-4 text-3xl font-semibold text-[#F5F3EE]">
            Daily & Monthly Sales Overview
          </h1>
          <p className="mt-2 text-sm text-[#B8B5AE] leading-relaxed">
            Sales analytics and store overview metrics are restricted to the store administrator. Signed-in shoppers can browse the catalog, save international cards, and purchase items.
          </p>
          {authError && (
            <p className="mt-4 text-xs text-[#BBF7D0] bg-[#14532D]/40 px-3.5 py-2.5 border border-[#6EE7B7]/40 rounded-xl">
              {authError}
            </p>
          )}
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={authBusy}
              onClick={() => void signInWithGoogle()}
              className="px-6 py-3 min-h-[44px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] disabled:opacity-60 active:scale-[0.98] transition-all cursor-pointer"
            >
              {authBusy ? 'Signing in...' : 'Sign in as Store Owner'}
            </button>
            <button
              type="button"
              onClick={onOpenShop}
              className="px-5 py-3 min-h-[44px] border border-white/15 bg-[#0B1020] text-[#F5F3EE] text-sm font-medium rounded-xl hover:border-[#6EE7B7] transition-colors cursor-pointer"
            >
              Browse Shop
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (!isAdmin) {
    return (
      <section className="max-w-3xl mx-auto px-5 sm:px-6 py-16">
        <div className="bg-[#121933] border border-white/10 rounded-3xl p-8 md:p-10 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
          <BarChart3 className="w-7 h-7 text-[#86EFAC]" />
          <h1 className="mt-4 text-3xl font-semibold text-[#F5F3EE]">
            Store Owner Access Only
          </h1>
          <p className="mt-2 text-sm text-[#B8B5AE] leading-relaxed">
            Signed in as {firebaseUser.email}. Sales overview analytics are restricted to the store owner. You can browse the global catalog and complete purchases with any saved international card.
          </p>
          <button
            type="button"
            onClick={onOpenShop}
            className="mt-6 px-6 py-3 min-h-[44px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.98] transition-all cursor-pointer"
          >
            Back to Global Catalog
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="max-w-7xl mx-auto px-5 sm:px-6 py-10 md:py-12 space-y-8">
      {/* Page Header & Global Chart Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 pb-7 border-b border-white/10">
        <div>
          <p className="text-xs tracking-[0.14em] uppercase text-[#86EFAC]">
            {isAdmin ? 'Store Performance · Daily & Monthly Sales' : 'Personal Account · Purchase Analytics'}
          </p>
          <h1 className="mt-2 text-3xl md:text-4xl font-semibold text-[#F5F3EE]">
            {isAdmin ? 'Sales Overview' : 'Order & Spend Overview'}
          </h1>
          <p className="mt-1.5 text-sm text-[#B8B5AE]">
            {isAdmin
              ? `Live revenue and order volume settled in ${currency} across days and months.`
              : `Your daily and monthly purchase activity displayed in ${currency}.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Metric Switcher */}
          <div className="inline-flex items-center p-1 bg-[#121933] border border-white/10 rounded-xl">
            <button
              type="button"
              onClick={() => setMetric('revenue')}
              className={`px-3.5 py-2 min-h-[36px] text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                metric === 'revenue'
                  ? 'bg-[#6EE7B7] text-[#0B1020] font-semibold'
                  : 'text-[#B8B5AE] hover:text-[#F5F3EE]'
              }`}
            >
              Sales ({currency})
            </button>
            <button
              type="button"
              onClick={() => setMetric('orders')}
              className={`px-3.5 py-2 min-h-[36px] text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                metric === 'orders'
                  ? 'bg-[#6EE7B7] text-[#0B1020] font-semibold'
                  : 'text-[#B8B5AE] hover:text-[#F5F3EE]'
              }`}
            >
              Orders Count
            </button>
          </div>

          {/* Chart Type Switcher */}
          <div className="inline-flex items-center p-1 bg-[#121933] border border-white/10 rounded-xl">
            <button
              type="button"
              onClick={() => setChartStyle('bar')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                chartStyle === 'bar'
                  ? 'bg-[#0B1020] text-[#86EFAC] border border-white/15'
                  : 'text-[#B8B5AE] hover:text-[#F5F3EE]'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Bars</span>
            </button>
            <button
              type="button"
              onClick={() => setChartStyle('line')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                chartStyle === 'line'
                  ? 'bg-[#0B1020] text-[#86EFAC] border border-white/15'
                  : 'text-[#B8B5AE] hover:text-[#F5F3EE]'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Trend</span>
            </button>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadAnalytics()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] bg-[#121933] border border-white/15 rounded-xl text-xs font-medium text-[#F5F3EE] hover:border-[#6EE7B7] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {loadError && (
        <div className="p-4 bg-[#14532D]/30 border border-[#6EE7B7]/40 rounded-2xl text-xs text-[#BBF7D0]">
          {loadError}
        </div>
      )}

      {/* 4-Column KPI Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-white/10 bg-[#121933] rounded-2xl overflow-hidden divide-y lg:divide-y-0 lg:divide-x divide-white/10">
        <div className="p-5">
          <p className="text-xs text-[#B8B5AE]">Today&apos;s Sales</p>
          <p className="mt-1.5 text-2xl font-semibold text-[#F5F3EE] font-mono-data tabular-nums">
            {loading ? '—' : formatMoneyFromUsdCents(kpis.todaySalesCents, currency)}
          </p>
          <p className="mt-1 text-xs text-[#86EFAC] tabular-nums">
            {kpis.todayOrders} {kpis.todayOrders === 1 ? 'order' : 'orders'} today
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#B8B5AE]">This Month</p>
          <p className="mt-1.5 text-2xl font-semibold text-[#F5F3EE] font-mono-data tabular-nums">
            {loading ? '—' : formatMoneyFromUsdCents(kpis.monthSalesCents, currency)}
          </p>
          <p className="mt-1 text-xs text-[#B8B5AE] tabular-nums">
            {kpis.monthOrders} {kpis.monthOrders === 1 ? 'order' : 'orders'} this month
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#B8B5AE]">Last 30 Days</p>
          <p className="mt-1.5 text-2xl font-semibold text-[#F5F3EE] font-mono-data tabular-nums">
            {loading ? '—' : formatMoneyFromUsdCents(kpis.last30DaysCents, currency)}
          </p>
          <p className="mt-1 text-xs text-[#B8B5AE] tabular-nums">
            {kpis.last30DaysOrders} {kpis.last30DaysOrders === 1 ? 'order' : 'orders'}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#B8B5AE]">
            {isAdmin ? 'Avg Order Value' : 'Total Orders'}
          </p>
          <p className="mt-1.5 text-2xl font-semibold text-[#F5F3EE] font-mono-data tabular-nums">
            {loading
              ? '—'
              : isAdmin
                ? formatMoneyFromUsdCents(kpis.avgOrderCents, currency)
                : activeOrders.length}
          </p>
          <p className="mt-1 text-xs text-[#B8B5AE] tabular-nums">
            {isAdmin
              ? `${activeOrders.length} completed · ${products.length} listed items`
              : `Total ${formatMoneyFromUsdCents(kpis.totalSalesCents, currency)}`}
          </p>
        </div>
      </div>

      {/* Empty data banner if zero orders yet */}
      {!loading && activeOrders.length === 0 && (
        <div className="p-5 bg-[#121933] border border-white/10 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Calendar className="w-5 h-5 text-[#86EFAC] shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-[#F5F3EE]">
                No completed orders recorded yet
              </p>
              <p className="text-xs text-[#B8B5AE] mt-0.5">
                The daily and monthly graphs below automatically populate as soon as customers complete orders.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenShop}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] bg-[#6EE7B7] text-[#0B1020] text-xs font-semibold rounded-xl hover:bg-[#93F5CB] whitespace-nowrap cursor-pointer"
            >
              <span>Browse Shop</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onOpenOrders}
              className="px-4 py-2 min-h-[40px] border border-white/15 bg-[#0B1020] text-xs font-medium text-[#F5F3EE] rounded-xl hover:border-[#6EE7B7] whitespace-nowrap cursor-pointer"
            >
              View Orders
            </button>
          </div>
        </div>
      )}

      {/* Dual Graphs: Daily Sales & Monthly Sales */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <SalesChartCard
          title="Daily Sales"
          subtitle={`Day-by-day ${metric === 'revenue' ? 'sales revenue' : 'order volume'} over the last ${dayRange} days`}
          buckets={dailyBuckets}
          metric={metric}
          chartStyle={chartStyle}
          currency={currency}
          rangeControls={
            <div className="inline-flex items-center p-1 bg-[#0B1020] border border-white/10 rounded-xl">
              {([7, 14, 30] as DayRange[]).map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setDayRange(days)}
                  className={`px-3 py-1.5 text-xs font-mono-data rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    dayRange === days
                      ? 'bg-[#6EE7B7] text-[#0B1020] font-semibold'
                      : 'text-[#B8B5AE] hover:text-[#F5F3EE]'
                  }`}
                >
                  {days}D
                </button>
              ))}
            </div>
          }
        />

        <SalesChartCard
          title="Monthly Sales"
          subtitle={`Month-by-month ${metric === 'revenue' ? 'sales revenue' : 'order volume'} across the last ${monthRange} months`}
          buckets={monthlyBuckets}
          metric={metric}
          chartStyle={chartStyle}
          currency={currency}
          rangeControls={
            <div className="inline-flex items-center p-1 bg-[#0B1020] border border-white/10 rounded-xl">
              {([6, 12] as MonthRange[]).map((months) => (
                <button
                  key={months}
                  type="button"
                  onClick={() => setMonthRange(months)}
                  className={`px-3 py-1.5 text-xs font-mono-data rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    monthRange === months
                      ? 'bg-[#6EE7B7] text-[#0B1020] font-semibold'
                      : 'text-[#B8B5AE] hover:text-[#F5F3EE]'
                  }`}
                >
                  {months}M
                </button>
              ))}
            </div>
          }
        />
      </div>

      {/* Bottom Breakdown Grid: Monthly Table + Top Items */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-[#121933] border border-white/10 rounded-3xl p-6 space-y-4 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-[#F5F3EE]">Monthly Breakdown</h2>
            <span className="text-xs text-[#B8B5AE]">{monthRange} months</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] uppercase tracking-[0.08em] text-[#B8B5AE]">
                  <th className="py-2.5 font-medium">Month</th>
                  <th className="py-2.5 text-right font-medium">Orders</th>
                  <th className="py-2.5 text-right font-medium">Sales ({currency})</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10 text-xs">
                {[...monthlyBuckets].reverse().map((row) => (
                  <tr key={row.key} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 text-[#F5F3EE] font-medium">{row.fullLabel}</td>
                    <td className="py-2.5 text-right font-mono-data text-[#B8B5AE] tabular-nums">
                      {row.orderCount}
                    </td>
                    <td className="py-2.5 text-right font-mono-data font-medium text-[#F5F3EE] tabular-nums">
                      {formatMoneyFromUsdCents(row.revenueUsdCents, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-6 bg-[#121933] border border-white/10 rounded-3xl p-6 space-y-4 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-[#F5F3EE]">
              {isAdmin ? 'Top Selling Products' : 'Most Ordered Products'}
            </h2>
            <button
              type="button"
              onClick={onOpenOrders}
              className="text-xs text-[#86EFAC] hover:underline cursor-pointer"
            >
              Open Orders
            </button>
          </div>

          {topItems.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <UserCheck className="w-6 h-6 text-[#86EFAC] mx-auto" />
              <p className="text-sm text-[#B8B5AE]">
                Product sales totals will appear here once orders are placed.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/10 text-[11px] uppercase tracking-[0.08em] text-[#B8B5AE]">
                    <th className="py-2.5 font-medium">Product</th>
                    <th className="py-2.5 text-right font-medium">Units</th>
                    <th className="py-2.5 text-right font-medium">Total ({currency})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10 text-xs">
                  {topItems.map((item) => (
                    <tr key={item.title} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 text-[#F5F3EE] font-medium max-w-[200px] truncate pr-3">
                        {item.title}
                      </td>
                      <td className="py-2.5 text-right font-mono-data text-[#B8B5AE] tabular-nums">
                        {item.units}
                      </td>
                      <td className="py-2.5 text-right font-mono-data font-medium text-[#F5F3EE] tabular-nums">
                        {formatMoneyFromUsdCents(item.revenueUsdCents, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
