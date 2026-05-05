// =============================================================
// VoiceLoop — Dashboard Admin
// apps/frontend/src/app/(dashboard)/admin/page.tsx
// =============================================================
'use client';
import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  TrendingUp, Users, MessageSquare, AlertTriangle,
  ThumbsUp, BarChart3, Sparkles, Clock, Filter,
  ArrowUpRight, ArrowDownRight
} from 'lucide-react';
import {
  AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend
} from 'recharts';
import { useGetAnalyticsOverviewQuery, useGetAnomaliesQuery } from '@/store/api/analyticsApi';
import { cn } from '@/lib/utils';

// =============================================================
// KPI Card
// =============================================================
interface KpiCardProps {
  label: string;
  value: string | number;
  change?: number;
  icon: React.ElementType;
  color: string;
  description?: string;
}

function KpiCard({ label, value, change, icon: Icon, color, description }: KpiCardProps) {
  const isPositive = (change || 0) >= 0;

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-[#0f0f1a] border border-white/8 rounded-2xl p-5 hover:border-white/15 transition-all"
    >
      <div className="flex items-start justify-between mb-4">
        <div className={cn('p-2.5 rounded-xl', color)}>
          <Icon className="w-5 h-5" />
        </div>
        {change !== undefined && (
          <div className={cn(
            'flex items-center gap-1 text-xs font-medium',
            isPositive ? 'text-emerald-400' : 'text-red-400'
          )}>
            {isPositive
              ? <ArrowUpRight className="w-3.5 h-3.5" />
              : <ArrowDownRight className="w-3.5 h-3.5" />
            }
            {Math.abs(change)}%
          </div>
        )}
      </div>
      <div className="text-2xl font-bold text-white mb-1 tabular-nums">{value}</div>
      <div className="text-sm text-slate-500">{label}</div>
      {description && <div className="text-xs text-slate-600 mt-1">{description}</div>}
    </motion.div>
  );
}

// =============================================================
// Couleurs sentiment
// =============================================================
const SENTIMENT_COLORS: Record<string, string> = {
  very_positive: '#10b981',
  positive:      '#34d399',
  neutral:       '#64748b',
  negative:      '#f97316',
  very_negative: '#ef4444',
};

const SENTIMENT_LABELS: Record<string, string> = {
  very_positive: 'Très positif',
  positive:      'Positif',
  neutral:       'Neutre',
  negative:      'Négatif',
  very_negative: 'Très négatif',
};

// =============================================================
// Custom Tooltip pour les charts
// =============================================================
function CustomTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-[#1a1a2e] border border-white/15 rounded-xl px-4 py-3 shadow-2xl">
      <p className="text-xs text-slate-400 mb-2">{label}</p>
      {payload.map((entry: any) => (
        <p key={entry.name} className="text-sm font-medium" style={{ color: entry.color }}>
          {entry.name}: <span className="text-white">{entry.value}</span>
        </p>
      ))}
    </div>
  );
}

// =============================================================
// Page principale Admin Dashboard
// =============================================================
export default function AdminDashboardPage() {
  const [period, setPeriod] = useState('30');

  const { data: overview, isLoading } = useGetAnalyticsOverviewQuery({ period });
  const { data: anomaliesData } = useGetAnomaliesQuery();

  const kpis = overview?.data?.kpis;
  const trend = (overview?.data?.trend || []) as any[];
  const sentimentDist = (overview?.data?.sentimentDistribution || []) as any[];
  const feedbacksByType = (overview?.data?.feedbacksByType || []) as any[];
  const feedbacksByStatus = (overview?.data?.feedbacksByStatus || []) as any[];
  const topThemes = (overview?.data?.topThemes || []) as any[];
  const anomalies = (anomaliesData?.data || []) as any[];

  return (
    <div className="min-h-screen bg-[#080810] text-white">
      {/* Header */}
      <div className="border-b border-white/6 px-8 py-6">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-white">Analytics</h1>
            <p className="text-sm text-slate-500 mt-0.5">
              Vue d'ensemble des feedbacks et de l'engagement
            </p>
          </div>

          {/* Sélecteur période */}
          <div className="flex items-center gap-2 bg-white/5 rounded-xl p-1 border border-white/8">
            {[
              { value: '7',  label: '7j' },
              { value: '30', label: '30j' },
              { value: '90', label: '90j' },
            ].map(({ value, label }) => (
              <button
                key={value}
                onClick={() => setPeriod(value)}
                className={cn(
                  'px-4 py-1.5 rounded-lg text-sm font-medium transition',
                  period === value
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-white'
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-8 py-8 space-y-8">

        {/* KPIs */}
        {isLoading ? (
          <div className="grid grid-cols-4 gap-4">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="bg-white/3 rounded-2xl h-32 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Total feedbacks"
              value={kpis?.totalFeedbacks || 0}
              change={12}
              icon={MessageSquare}
              color="bg-indigo-500/15 text-indigo-400"
            />
            <KpiCard
              label={`Feedbacks (${period}j)`}
              value={kpis?.feedbacksThisPeriod || 0}
              change={8}
              icon={TrendingUp}
              color="bg-emerald-500/15 text-emerald-400"
            />
            <KpiCard
              label="Votes totaux"
              value={kpis?.totalVotes || 0}
              change={-3}
              icon={ThumbsUp}
              color="bg-violet-500/15 text-violet-400"
            />
            <KpiCard
              label="Anomalies détectées"
              value={anomalies.length}
              icon={AlertTriangle}
              color="bg-red-500/15 text-red-400"
              description="Nécessitent attention"
            />
          </div>
        )}

        {/* Charts row 1 */}
        <div className="grid grid-cols-3 gap-6">

          {/* Trend feedbacks */}
          <div className="col-span-2 bg-[#0f0f1a] border border-white/8 rounded-2xl p-6">
            <h3 className="text-sm font-semibold text-slate-300 mb-6 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-indigo-400" />
              Feedbacks par jour
            </h3>
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart data={trend} margin={{ top: 5, right: 5, bottom: 0, left: -20 }}>
                <defs>
                  <linearGradient id="colorFeedbacks" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#6366f1" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#ffffff08" />
                <XAxis
                  dataKey="day"
                  tickFormatter={(v) => new Date(v).toLocaleDateString('fr', { day: '2-digit', month: '2-digit' })}
                  tick={{ fill: '#64748b', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis tick={{ fill: '#64748b', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip content={<CustomTooltip />} />
                <Area
                  type="monotone"
                  dataKey="count"
                  name="Feedbacks"
                  stroke="#6366f1"
                  strokeWidth={2.5}
                  fill="url(#colorFeedbacks)"
                  dot={false}
                  activeDot={{ r: 5, fill: '#6366f1', strokeWidth: 0 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          {/* Sentiment pie */}
          <div className="bg-[#0f0f1a] border border-white/8 rounded-2xl p-6">
            <h3 className="text-sm font-semibold text-slate-300 mb-6 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-violet-400" />
              Sentiments
            </h3>
            <ResponsiveContainer width="100%" height={160}>
              <PieChart>
                <Pie
                  data={sentimentDist}
                  dataKey="_count"
                  nameKey="label"
                  cx="50%"
                  cy="50%"
                  innerRadius={45}
                  outerRadius={70}
                  paddingAngle={3}
                >
                  {sentimentDist.map((entry: any) => (
                    <Cell
                      key={entry.label}
                      fill={SENTIMENT_COLORS[entry.label] || '#64748b'}
                    />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value, name) => [value, SENTIMENT_LABELS[name as string] || name]}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="space-y-1.5 mt-2">
              {sentimentDist.map((entry: any) => (
                <div key={entry.label} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <div
                      className="w-2.5 h-2.5 rounded-full"
                      style={{ backgroundColor: SENTIMENT_COLORS[entry.label] }}
                    />
                    <span className="text-slate-400">{SENTIMENT_LABELS[entry.label] || entry.label}</span>
                  </div>
                  <span className="text-slate-300 font-medium tabular-nums">{entry._count}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Charts row 2 */}
        <div className="grid grid-cols-3 gap-6">

          {/* Types bar chart */}
          <div className="bg-[#0f0f1a] border border-white/8 rounded-2xl p-6">
            <h3 className="text-sm font-semibold text-slate-300 mb-6">Types de feedbacks</h3>
            <ResponsiveContainer width="100%" height={180}>
              <BarChart data={feedbacksByType} margin={{ left: -25 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ffffff08" />
                <XAxis dataKey="type" tick={{ fill: '#64748b', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#64748b', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip content={<CustomTooltip />} />
                <Bar dataKey="_count" name="Feedbacks" fill="#6366f1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Top thèmes */}
          <div className="bg-[#0f0f1a] border border-white/8 rounded-2xl p-6">
            <h3 className="text-sm font-semibold text-slate-300 mb-4 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-400" />
              Top thèmes IA
            </h3>
            <div className="space-y-3">
              {topThemes.slice(0, 6).map((theme: any, i: number) => (
                <div key={theme.theme} className="flex items-center gap-3">
                  <span className="text-xs text-slate-600 w-4 tabular-nums">{i + 1}</span>
                  <div className="flex-1">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm text-slate-300 capitalize">{theme.theme}</span>
                      <span className="text-xs text-slate-500 tabular-nums">{theme.count}</span>
                    </div>
                    <div className="h-1.5 bg-white/5 rounded-full overflow-hidden">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${(theme.count / topThemes[0]?.count) * 100}%` }}
                        transition={{ delay: i * 0.1, duration: 0.6, ease: 'easeOut' }}
                        className="h-full bg-indigo-500 rounded-full"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Anomalies récentes */}
          <div className="bg-[#0f0f1a] border border-red-500/15 rounded-2xl p-6">
            <h3 className="text-sm font-semibold text-red-300 mb-4 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" />
              Anomalies récentes
            </h3>
            {anomalies.length === 0 ? (
              <div className="text-center py-6">
                <div className="text-2xl mb-2">✅</div>
                <p className="text-sm text-slate-500">Aucune anomalie détectée</p>
              </div>
            ) : (
              <div className="space-y-3">
                {anomalies.slice(0, 4).map((anomaly: any) => (
                  <div
                    key={anomaly.id}
                    className="flex items-start gap-3 p-3 bg-red-950/20 rounded-xl border border-red-500/15 cursor-pointer hover:border-red-500/30 transition"
                  >
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-sm text-slate-300 truncate">{anomaly.feedback?.title}</p>
                      <p className="text-xs text-red-400 mt-0.5 line-clamp-2">
                        {anomaly.anomalyReason}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

      </div>
    </div>
  );
}
