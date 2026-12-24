import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity, AlertTriangle, ArrowRight, CheckCircle2, Factory,
  FileBarChart, IndianRupee, Layers, PieChart as PieChartIcon, Plus, Settings2, Users, Wrench,
} from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import KpiCard from '../components/KpiCard';
import DataTable from '../components/DataTable';
import Modal from '../components/Modal';
import DashboardAreaPlotSection from '../components/DashboardAreaPlotSection';
import { formatCurrency, formatNumber, monthStartIso, todayIso } from '../utils/formatters';
import { usePanLabels } from '../utils/panLabels';

const MD_CACHE_KEY = 'sbm_md_dashboard_v1';

function readMdCache() {
  try {
    const raw = sessionStorage.getItem(MD_CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const PIE_COLORS = [
  '#ef4444', '#f97316', '#d9f99d', '#4ade80', '#16a34a',
  '#34d399', '#2dd4bf', '#67e8f9', '#60a5fa', '#93c5fd',
];

function formatIntCurrency(val, symbol = '₹') {
  const num = Math.round(Number(val || 0));
  if (!Number.isFinite(num)) return `${symbol}0`;
  return `${symbol}${num.toLocaleString('en-IN')}`;
}

function MdPieCard({ title, rows, metricLabel = 'MT', selectedName = null }) {
  const totalMetric = rows.reduce((sum, r) => sum + Number(r.metric || 0), 0);
  const totalFallback = rows.reduce((sum, r) => sum + Number(r.fallback || 1), 0);
  const hasRealMetric = totalMetric > 0;
  const chartData = rows.map((r, idx) => {
    const pct = hasRealMetric
      ? Math.round((Number(r.metric || 0) / totalMetric) * 100)
      : (totalFallback > 0 ? Math.round((Number(r.fallback || 1) / totalFallback) * 100) : 0);
    return {
      ...r,
      chartVal: hasRealMetric ? Math.max(Number(r.metric || 0), 0.0001) : Math.max(Number(r.fallback || 1), 1),
      pct,
      color: PIE_COLORS[idx % PIE_COLORS.length],
    };
  });

  const renderSliceLabel = ({ cx, cy, midAngle, innerRadius, outerRadius, index }) => {
    const RADIAN = Math.PI / 180;
    const radius = innerRadius + (outerRadius - innerRadius) * 0.58;
    const x = cx + radius * Math.cos(-midAngle * RADIAN);
    const y = cy + radius * Math.sin(-midAngle * RADIAN);
    const pct = chartData[index]?.pct ?? 0;
    if (pct < 4) return null;
    return (
      <text x={x} y={y} fill="#1e293b" textAnchor="middle" dominantBaseline="central" fontSize={10.5} fontWeight={700}>
        {pct}
      </text>
    );
  };

  return (
    <div className="card">
      <div className="card-header">
        <span className="card-title"><PieChartIcon size={14} /> {title} (%)</span>
      </div>
      <div className="card-body">
        {chartData.length === 0 ? (
          <div className="state-box-sm">No data available.</div>
        ) : (
          <div className="donut-overview-wrap" style={{ gridTemplateColumns: '175px minmax(0, 1fr)' }}>
            <div style={{ width: 175, height: 175, margin: '0 auto' }}>
              <ResponsiveContainer>
                <PieChart>
                  <Pie
                    data={chartData}
                    dataKey="chartVal"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={0}
                    outerRadius={76}
                    labelLine={false}
                    label={renderSliceLabel}
                    paddingAngle={1}
                  >
                    {chartData.map((entry, idx) => (
                      <Cell
                        key={entry.name}
                        fill={entry.color}
                        stroke="#ffffff"
                        strokeWidth={selectedName && entry.name === selectedName ? 3 : (idx === 0 ? 2 : 1)}
                      />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(val, name, props) => [
                      `${formatNumber(props?.payload?.metric ?? 0, 0)} ${metricLabel} (${props?.payload?.pct ?? 0}%)`,
                      props?.payload?.name || name,
                    ]}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="donut-legend-list" style={{ maxHeight: 175 }}>
              {chartData.map((entry) => (
                <div
                  key={entry.name}
                  className={`donut-legend-row ${selectedName && entry.name === selectedName ? 'is-selected' : ''}`}
                  style={{ cursor: 'default' }}
                >
                  <span className="donut-legend-left">
                    <span className="donut-legend-dot" style={{ background: entry.color, borderRadius: 2 }} />
                    <span className="donut-legend-name">{entry.name}</span>
                  </span>
                  <span className="donut-legend-val">
                    <strong>{entry.pct}%</strong> ({formatNumber(entry.metric, 0)} {metricLabel})
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function formatCompactInr(val) {
  const num = Math.round(Number(val || 0));
  if (num >= 10000000) return `₹${Math.round(num / 10000000)}Cr`;
  if (num >= 100000) return `₹${Math.round(num / 100000)}L`;
  if (num >= 1000) return `₹${Math.round(num / 1000)}K`;
  return `₹${num}`;
}

function ProductionHistogramCard({ title, data, xKey, isPreview, onOpen }) {
  const [mode, setMode] = useState('SALT');
  const totalSalt = data.reduce((s, r) => s + Number(r.SaltMT || 0), 0);
  const totalCost = Math.round(data.reduce((s, r) => s + Number(r.CostAmount || 0), 0));
  const showSalt = mode === 'SALT';
  const showCost = mode === 'COST';
  return (
    <div className="card">
      <div className="card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div style={{ cursor: 'pointer' }} onClick={onOpen}>
          <span className="card-title">{title}</span>
          <div style={{ fontSize: 11.5, color: 'var(--color-text-muted)', marginTop: 2 }}>
            Total: <strong>{formatNumber(totalSalt, 0)} MT</strong> | <strong>{formatCompactInr(totalCost)}</strong>
          </div>
        </div>
        <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
          <button type="button" className={`btn btn-sm ${mode === 'SALT' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setMode('SALT')}>Salt Wise</button>
          <button type="button" className={`btn btn-sm ${mode === 'COST' ? 'btn-teal' : 'btn-outline'}`} onClick={() => setMode('COST')}>Cost Wise</button>
          {isPreview && (
            <span
              style={{
                fontSize: 11,
                color: '#92400e',
                background: '#fef3c7',
                padding: '2px 8px',
                borderRadius: 999,
                fontWeight: 700,
              }}
            >
              Virtual Preview Data
            </span>
          )}
        </div>
      </div>
      <div className="card-body chart-box">
        <ResponsiveContainer>
          <BarChart
            data={data}
            barCategoryGap="6%"
            barGap={2}
            margin={{ top: 10, right: 10, left: 4, bottom: 2 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
            <XAxis
              dataKey={xKey}
              tick={{ fontSize: 11.5, fontWeight: 600, fill: '#334155' }}
              axisLine={{ stroke: '#cbd5e1' }}
              tickLine={false}
            />
            {showSalt && (
              <YAxis
                yAxisId="mt"
                orientation="left"
                width={56}
                tick={{ fontSize: 11, fill: '#0f2942' }}
                tickFormatter={(v) => `${v} MT`}
                axisLine={false}
                tickLine={false}
              />
            )}
            {showCost && (
              <YAxis
                yAxisId="cost"
                orientation="right"
                width={60}
                tick={{ fontSize: 11, fill: '#0d6e6e' }}
                tickFormatter={formatCompactInr}
                axisLine={false}
                tickLine={false}
              />
            )}
            <Tooltip content={<ProductionCostTooltip />} cursor={{ fill: 'rgba(15, 41, 66, 0.05)' }} />
            <Legend wrapperStyle={{ fontSize: 12, paddingTop: 4 }} />
            {showSalt && (
              <Bar
                yAxisId="mt"
                dataKey="SaltMT"
                name="Salt (MT)"
                fill="#0f2942"
                radius={[4, 4, 0, 0]}
                maxBarSize={42}
              />
            )}
            {showCost && (
              <Bar
                yAxisId="cost"
                dataKey="CostAmount"
                name="Cost (₹)"
                fill="#0d6e6e"
                radius={[4, 4, 0, 0]}
                maxBarSize={42}
              />
            )}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function ProductionCostTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload || {};
  return (
    <div
      style={{
        background: '#ffffff',
        border: '1px solid #cbd5e1',
        borderRadius: 8,
        padding: '8px 10px',
        fontSize: 12,
        boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
      }}
    >
      <div style={{ fontWeight: 700, color: '#0f2942', marginBottom: 4 }}>
        {label} {row.isVirtualPreview ? '(Virtual Sample)' : ''}
      </div>
      <div>Salt Production: <strong>{formatNumber(row.SaltMT, 0)} MT</strong></div>
      <div>Total Cost: <strong>{formatIntCurrency(row.CostAmount)}</strong></div>
      {Number(row.ProductionCostINR || 0) > 0 && (
        <div style={{ color: '#475569', fontSize: 11 }}>MD Rate Cost: {formatIntCurrency(row.ProductionCostINR)}</div>
      )}
      {Number(row.ExpenseINR || 0) > 0 && (
        <div style={{ color: '#475569', fontSize: 11 }}>Expenses: {formatIntCurrency(row.ExpenseINR)}</div>
      )}
    </div>
  );
}

export default function MdDashboard() {
  const navigate = useNavigate();
  const { patthyLabel, theppamLabel } = usePanLabels();
  const { toast } = useToast();
  const [filters] = useState({
    startDate: monthStartIso(),
    endDate: todayIso(),
  });
  const [refreshTick, setRefreshTick] = useState(0);
  const [data, setData] = useState(() => readMdCache() || { kpis: {}, charts: {}, tables: {} });
  const [error, setError] = useState('');
  const [loadInCost, setLoadInCost] = useState(() => String(readMdCache()?.kpis?.LoadInCostPerMT ?? 10000));
  const [loadOutCost, setLoadOutCost] = useState(() => String(readMdCache()?.kpis?.LoadOutCostPerMT ?? 10000));
  const [gypsumLoadInCost, setGypsumLoadInCost] = useState(() => String(readMdCache()?.kpis?.GypsumLoadInCostPerMT ?? 1000));
  const [gypsumLoadOutCost, setGypsumLoadOutCost] = useState(() => String(readMdCache()?.kpis?.GypsumLoadOutCostPerMT ?? 1000));
  const [histProductType, setHistProductType] = useState('SALT');
  const [areaModal, setAreaModal] = useState(false);
  const [newArea, setNewArea] = useState({ areaName: '', acres: '10' });
  const [tableAreaModal, setTableAreaModal] = useState(null);
  const [tableAreaPlots, setTableAreaPlots] = useState([]);
  const [tableAreaLoading, setTableAreaLoading] = useState(false);
  const [histArea, setHistArea] = useState('');
  const [registeredAreas, setRegisteredAreas] = useState([]);
  const [areaHistCharts, setAreaHistCharts] = useState({ monthlyComparison: [], yearlyProduction: [] });
  const [harvestSummary, setHarvestSummary] = useState(null);
  const areaSectionRef = useRef(null);

  const loadRegisteredAreas = () => {
    axiosClient.get('/location-plots/pan-data')
      .then((res) => {
        const rows = res.data?.data || [];
        const codes = [...new Set(rows.map((r) => r.LocationCode || r.LocationName).filter(Boolean))];
        setRegisteredAreas(codes);
      })
      .catch(() => {});
  };

  useEffect(() => {
    let active = true;
    axiosClient.get('/location-plots/pan-data')
      .then((res) => {
        if (!active) return;
        const rows = res.data?.data || [];
        const codes = [...new Set(rows.map((r) => r.LocationCode || r.LocationName).filter(Boolean))];
        setRegisteredAreas(codes);
      })
      .catch(() => {});
    axiosClient.get(`/salt-harvest/summary?today=${encodeURIComponent(todayIso())}`)
      .then((res) => {
        if (!active) return;
        setHarvestSummary(res.data?.data || null);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const openTableAreaAnalytics = async (areaCode) => {
    setTableAreaModal(areaCode);
    setTableAreaLoading(true);
    setTableAreaPlots([]);
    try {
      const p = new URLSearchParams({ locationCode: areaCode });
      if (filters.startDate) p.set('startDate', filters.startDate);
      if (filters.endDate) p.set('endDate', filters.endDate);
      const res = await axiosClient.get(`/location-plots/pan-data?${p.toString()}`);
      setTableAreaPlots(res.data?.data || []);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setTableAreaLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([key, val]) => {
      if (val) params.set(key, val);
    });
    params.set('productType', histProductType);

    axiosClient
      .get(`/dashboard/md?${params.toString()}`)
      .then((res) => {
        if (!active) return;
        const payload = res.data.data || { kpis: {}, charts: {}, tables: {} };
        setData(payload);
        setError('');
        try {
          sessionStorage.setItem(MD_CACHE_KEY, JSON.stringify(payload));
        } catch { /* ignore storage quota errors */ }
        if (payload?.kpis) {
          setLoadInCost(String(payload.kpis.LoadInCostPerMT ?? 10000));
          setLoadOutCost(String(payload.kpis.LoadOutCostPerMT ?? 10000));
          setGypsumLoadInCost(String(payload.kpis.GypsumLoadInCostPerMT ?? 1000));
          setGypsumLoadOutCost(String(payload.kpis.GypsumLoadOutCostPerMT ?? 1000));
        }
      })
      .catch((err) => {
        if (active) setError(getErrorMessage(err));
      });

    return () => { active = false; };
  }, [filters, refreshTick, histProductType]);

  const reloadDashboard = () => {
    setRefreshTick((n) => n + 1);
  };

  const k = data?.kpis || {};
  const c = data?.charts || {};
  const t = data?.tables || {};

  const ratePerMT = histProductType === 'GYPSUM'
    ? Number(k.GypsumLoadInCostPerMT ?? gypsumLoadInCost ?? 1000)
    : Number(k.LoadInCostPerMT ?? loadInCost ?? 10000);
  const isGypsumHist = histProductType === 'GYPSUM';

  const buildMonthlyHistogram = (rows = []) => {
    const baseMonths = rows.length > 0
      ? rows
      : [
          { MonthKey: '2026-07' }, { MonthKey: '2026-08' }, { MonthKey: '2026-09' },
          { MonthKey: '2026-10' }, { MonthKey: '2026-11' }, { MonthKey: '2026-12' },
        ];
    const samples = isGypsumHist ? [18, 24, 29, 34, 38, 42] : [142, 168, 195, 224, 248, 285];
    return baseMonths.map((r, idx) => {
      const hasReal = Number(r.SaltMT || 0) > 0 || Number(r.CostAmount || 0) > 0;
      if (hasReal) return r;
      const sampleMt = samples[idx % samples.length];
      const sampleCost = sampleMt * ratePerMT;
      return {
        ...r,
        SaltMT: sampleMt,
        ProductionCostINR: sampleCost,
        CostAmount: sampleCost,
        isVirtualPreview: true,
      };
    });
  };

  const buildYearlyHistogram = (rows = []) => {
    const byYear = new Map((rows || []).map((r) => [String(r.YearNum), r]));
    const defaultYears = ['2024', '2025', '2026'];
    const allYears = [...new Set([...defaultYears, ...byYear.keys()])].sort();
    const samples = isGypsumHist ? { '2024': 220, '2025': 265, '2026': 185 } : { '2024': 1820, '2025': 2150, '2026': 1262 };
    return allYears.map((yr) => {
      const existing = byYear.get(yr);
      const hasReal = existing && (Number(existing.SaltMT || 0) > 0 || Number(existing.CostAmount || 0) > 0);
      if (hasReal) return existing;
      const sampleMt = samples[yr] || (isGypsumHist ? 200 : 1500);
      const sampleCost = sampleMt * ratePerMT;
      return {
        YearNum: yr,
        SaltMT: sampleMt,
        ProductionCostINR: sampleCost,
        CostAmount: sampleCost,
        isVirtualPreview: true,
      };
    });
  };

  const hasRealMonthly = (c.monthlyComparison || []).some(
    (r) => Number(r.SaltMT || 0) > 0 || Number(r.CostAmount || 0) > 0
  );
  const monthlyHistogramData = buildMonthlyHistogram(c.monthlyComparison || []);

  const hasRealYearly = (c.yearlyProduction || []).some(
    (r) => Number(r.SaltMT || 0) > 0 || Number(r.CostAmount || 0) > 0
  );
  const yearlyHistogramData = buildYearlyHistogram(c.yearlyProduction || []);
  const areaMonthlyHistogramData = histArea ? buildMonthlyHistogram(areaHistCharts.monthlyComparison || []) : monthlyHistogramData;
  const areaYearlyHistogramData = histArea ? buildYearlyHistogram(areaHistCharts.yearlyProduction || []) : yearlyHistogramData;

  return (
    <div>
      {/* ── Top Executive Header Bar ── */}
      <div className="flex-gap mb-2" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
        <div className="md-brand-banner">SBM ERP SYSTEM</div>
        <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setAreaModal(true)}>
            <Plus size={14} /> Add Area
          </button>
          <button type="button" className="btn btn-teal btn-sm" onClick={() => navigate('/reports')}>
            <FileBarChart size={14} /> Reports
          </button>
        </div>
      </div>

      {error && <div className="alert-banner danger">{error}</div>}
      <>
        {/* ── 1. Operations & Saltpan Production Summary ── */}
        <div className="md-section-header">
          <div>
            <div className="md-section-title"><Layers size={16} /> Operations &amp; Saltpan Production</div>
          </div>
        </div>

        <div className="kpi-grid">
          <KpiCard label="Total Areas / Total Acres" value={`${k.TotalAreas ?? 0} Areas | ${formatNumber(k.TotalAcres, 0)} Ac`} icon={Layers} variant="navy" onClick={() => navigate('/pan-data')} />
          <KpiCard
            label={patthyLabel}
            value={(
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 14, lineHeight: 1.35 }}>
                <div>Total: {k.TotalPatthy ?? 0}</div>
                <div>Active: {k.ActivePatthy ?? 0}</div>
                <div>Inactive: {k.InactivePatthy ?? 0}</div>
              </div>
            )}
            icon={Layers}
            onClick={() => navigate('/pan-data')}
          />
          <KpiCard
            label={theppamLabel}
            value={(
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 14, lineHeight: 1.35 }}>
                <div>Total: {k.TotalTheppam ?? 0}</div>
                <div>Active: {k.ActiveTheppam ?? 0}</div>
                <div>Inactive: {k.InactiveTheppam ?? 0}</div>
              </div>
            )}
            icon={Layers}
            onClick={() => navigate('/pan-data')}
          />
          <KpiCard
            label="Total Salt Production"
            value={`${formatNumber(k.TotalSaltProductionMT, 0)} MT`}
            meta={(
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 2 }}>
                {((k.TopSaltProductionDetails || []).length > 0
                  ? k.TopSaltProductionDetails.slice(0, 4)
                  : [
                      { AreaLocation: 'KKS', SectionName: 'Plot 1', ProductName: 'Crystal Salt', SaltMT: 142 },
                      { AreaLocation: 'TSM-1', SectionName: 'North Plot', ProductName: 'Industrial Salt', SaltMT: 96 },
                    ]
                ).map((d, i) => (
                  <span key={`${d.AreaLocation}-${d.SectionName}-${i}`}>
                    Area: {d.AreaLocation}, Plot: {d.SectionName}, Product: {d.ProductName || 'Salt'} ({formatNumber(d.SaltMT, 0)} MT)
                  </span>
                ))}
              </div>
            )}
            icon={Factory}
            variant="teal"
            onClick={() => navigate('/salt-production')}
          />
          <KpiCard
            label="Active Pan Production"
            value={`${formatNumber(k.ActivePanProductionMT, 0)} MT | ${formatIntCurrency(k.ActivePanProductionMoney)}`}
            icon={Factory}
            variant={(k.ActiveProductionShortageMT ?? 0) > 0 ? 'warning' : 'teal'}
            onClick={() => navigate('/salt-production')}
          />
          <KpiCard
            label="Inactive Pan Production"
            value={`${formatNumber(k.InactivePanProductionMT, 0)} MT | ${formatIntCurrency(k.InactivePanProductionMoney)}`}

            icon={Factory}
            variant="navy"
            onClick={() => navigate('/salt-production')}
          />
          <KpiCard
            label="Workers Present (Today)"
            value={`Present: ${k.WorkersPresentToday ?? 0}`}
            icon={Users}
            variant="teal"
            onClick={() => navigate('/labour')}
          />
          <KpiCard
            label="Pending Approvals (Unapproved by Manager)"
            value={k.PendingApprovals ?? 0}
            icon={AlertTriangle}
            variant={(k.PendingApprovals ?? 0) > 0 ? 'danger' : 'teal'}
            onClick={() => navigate('/production/validation-approval')}
          />
          <KpiCard
            label="Salary Sent to Workers"
            value={formatIntCurrency(k.TotalCumulativeSalarySent)}

            icon={IndianRupee}
            variant="teal"
            onClick={() => navigate('/labour')}
          />
          <KpiCard
            label="Pending Worker Salary (Auto Daily)"
            value={formatIntCurrency(k.SalaryNewPendingBalance)}
            icon={IndianRupee}
            variant={(k.SalaryNewPendingBalance ?? 0) > 0 ? 'warning' : 'navy'}
            onClick={() => navigate('/labour')}
          />
        </div>

        {/* ── Harvesting Schedule Summary ── */}
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <span className="card-title">
              <CheckCircle2 size={15} /> Harvesting Schedule
            </span>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => navigate('/salt-harvest')}
            >
              Open Schedule <ArrowRight size={13} />
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
            {[
              { label: 'Due Today', value: harvestSummary?.dueToday ?? 0, color: '#d97706', bg: '#fffbeb', border: '#fde68a' },
              { label: 'Upcoming', value: harvestSummary?.upcoming ?? 0, color: '#2563eb', bg: '#eff6ff', border: '#bfdbfe' },
              { label: 'Completed', value: harvestSummary?.completed ?? 0, color: '#16a34a', bg: '#f0fdf4', border: '#bbf7d0' },
              { label: 'Overdue', value: harvestSummary?.overdue ?? 0, color: '#dc2626', bg: '#fef2f2', border: '#fecaca' },
              { label: 'Inactive', value: harvestSummary?.inactive ?? 0, color: '#64748b', bg: '#f8fafc', border: '#cbd5e1' },
            ].map((item) => (
              <div
                key={item.label}
                onClick={() => navigate('/salt-harvest')}
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: item.bg,
                  border: `1px solid ${item.border}`,
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontSize: 11, fontWeight: 600, color: '#475569', textTransform: 'uppercase' }}>{item.label}</div>
                <div style={{ fontSize: 22, fontWeight: 800, color: item.color, marginTop: 2 }}>{item.value}</div>
              </div>
            ))}
          </div>
        </div>

        <DashboardAreaPlotSection
          ref={areaSectionRef}
          startDate={filters.startDate}
          endDate={filters.endDate}
          onAddArea={() => setAreaModal(true)}
        />

        {/* ── 2. Machinery Status & Repairs Overview ── */}
        <div className="md-section-header">
          <div>
            <div className="md-section-title"><Wrench size={16} /> Machinery Status</div>
          </div>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate('/machinery')}>
            Open Machinery Page <ArrowRight size={13} />
          </button>
        </div>

        <div className="kpi-grid">
          <KpiCard
            label="Total Machinery"
            value={formatNumber(k.TotalMachines, 0)}
            meta={`${k.TotalMachineTypes ?? 0} Machine Type(s)`}
            icon={Settings2}
            variant="navy"
            onClick={() => navigate('/machinery')}
          />
          <KpiCard
            label="Machines Working"
            value={formatNumber(k.WorkingMachines, 0)}
            meta={`Not in use: ${formatNumber(k.NotInUseMachines, 0)}`}
            icon={CheckCircle2}
            variant="teal"
            onClick={() => navigate('/machinery')}
          />
          <KpiCard
            label="Given to be Repaired"
            value={formatNumber(k.RepairMachines, 0)}
            meta={`Repair Cost: ${formatIntCurrency(k.TotalMachineRepairCost)}`}
            icon={Wrench}
            variant={(k.RepairMachines ?? 0) > 0 ? 'warning' : 'navy'}
            onClick={() => navigate('/machinery')}
          />
          <KpiCard
            label="Not Given to Workshop"
            value={formatNumber(k.IssueNotWorkingMachines, 0)}
            meta={(k.IssueNotWorkingMachines ?? 0) > 0 ? 'Requires workshop attention' : 'All clear'}
            icon={AlertTriangle}
            variant={(k.IssueNotWorkingMachines ?? 0) > 0 ? 'danger' : 'teal'}
            onClick={() => navigate('/machinery')}
          />
          <KpiCard
            label="Substitute Machinery Overall"
            value={formatNumber(k.TotalSubstituteMachines, 0)}
            meta={`${k.SubstituteTypesCount ?? 0} Machine Type(s) · ${k.ZeroSubstituteTypesCount ?? 0} with 0 substitute`}
            icon={Settings2}
            variant={(k.ZeroSubstituteTypesCount ?? 0) > 0 ? 'warning' : 'teal'}
            onClick={() => navigate('/machinery')}
          />
        </div>

        {/* ── 3. Financials, Loads & Stock (Salt & Gypsum Separate) ── */}
        <div className="md-section-header">
          <div>
            <div className="md-section-title"><IndianRupee size={16} /> Salt Stock, Loads &amp; MD Cost</div>
          </div>
        </div>

        <div className="kpi-grid">
          <KpiCard label="Salt Opening Stock" value={`${formatNumber(k.TotalOpeningSaltStockMT, 0)} MT | ${formatIntCurrency(k.SaltOpeningStockCost)}`} icon={Layers} variant="navy" onClick={() => navigate('/inventory')} />
          <KpiCard
            label="Salt Closing Stock"
            value={`${formatNumber(k.TotalSaltStockMT, 0)} MT | ${formatIntCurrency(k.SaltStockCost)}`}
            meta={`Opening (${formatNumber(k.TotalOpeningSaltStockMT, 0)}) + In (${formatNumber(k.TotalSaltStockInMT, 0)}) − Out (${formatNumber(k.TotalSaltStockOutMT, 0)})`}
            icon={Layers}
            variant="teal"
            onClick={() => navigate('/inventory')}
          />
          <KpiCard label="Load In" value={`${formatNumber(k.IncomingQtyMT, 0)} MT`} meta={`MD Cost: ${formatIntCurrency(k.IncomingCost)}`} icon={Activity} onClick={() => navigate('/inventory')} />
          <KpiCard label="Load Out" value={`${formatNumber(k.OutgoingQtyMT, 0)} MT`} meta={`MD Cost: ${formatIntCurrency(k.OutgoingCost)}`} icon={Activity} onClick={() => navigate('/dispatch')} />
          <KpiCard label="Total MD Cost" value={formatIntCurrency(k.TotalMDCost)} meta="Load In + Load Out + Opening Stock Cost" icon={IndianRupee} variant="navy" onClick={() => navigate('/expenses')} />
        </div>

        <div className="md-section-header">
          <div>
            <div className="md-section-title"><Layers size={16} /> Gypsum Stock</div>
          </div>
        </div>

        <div className="kpi-grid">
          <KpiCard label="Gypsum Opening Stock" value={`${formatNumber(k.TotalOpeningGypsumStockMT, 0)} MT | ${formatIntCurrency(k.GypsumOpeningStockCost)}`} icon={Layers} variant="navy" onClick={() => navigate('/inventory')} />
          <KpiCard
            label="Gypsum Closing Stock"
            value={`${formatNumber(k.TotalGypsumStockMT, 0)} MT | ${formatIntCurrency(k.GypsumStockCost)}`}
            meta={`Opening (${formatNumber(k.TotalOpeningGypsumStockMT, 0)}) + In (${formatNumber(k.TotalGypsumStockInMT, 0)}) − Out (${formatNumber(k.TotalGypsumStockOutMT, 0)})`}
            icon={Layers}
            variant="teal"
            onClick={() => navigate('/inventory')}
          />
          <KpiCard label="Gypsum Load In" value={`${formatNumber(k.GypsumIncomingQtyMT, 0)} MT`} meta={`MD Cost: ${formatIntCurrency(k.GypsumIncomingCost)}`} icon={Activity} onClick={() => navigate('/inventory')} />
          <KpiCard label="Gypsum Load Out" value={`${formatNumber(k.GypsumOutgoingQtyMT, 0)} MT`} meta={`MD Cost: ${formatIntCurrency(k.GypsumOutgoingCost)}`} icon={Activity} onClick={() => navigate('/dispatch')} />
          <KpiCard label="Total Gypsum MD Cost" value={formatIntCurrency(k.GypsumTotalMDCost)} meta="Gypsum Load In + Load Out + Opening Cost" icon={IndianRupee} variant="navy" onClick={() => navigate('/expenses')} />
        </div>

        {/* MD Cost Configuration */}
        <div className="card mb-4" style={{ padding: 16 }}>
          <div className="flex-gap" style={{ justifyContent: 'space-between', flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>MD Cost Configuration (₹ per MT Unit)</div>
            </div>
            <div className="flex-gap" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div className="form-group">
                <label className="form-label">Salt Load In (₹/MT)</label>
                <input type="number" min="0" step="100" className="form-control" style={{ width: 135 }} value={loadInCost} onChange={(e) => setLoadInCost(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">Salt Load Out (₹/MT)</label>
                <input type="number" min="0" step="100" className="form-control" style={{ width: 135 }} value={loadOutCost} onChange={(e) => setLoadOutCost(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">Gypsum Load In (₹/MT)</label>
                <input type="number" min="0" step="100" className="form-control" style={{ width: 135 }} value={gypsumLoadInCost} onChange={(e) => setGypsumLoadInCost(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">Gypsum Load Out (₹/MT)</label>
                <input type="number" min="0" step="100" className="form-control" style={{ width: 135 }} value={gypsumLoadOutCost} onChange={(e) => setGypsumLoadOutCost(e.target.value)} />
              </div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  try {
                    await axiosClient.post('/dashboard/md/config', {
                      loadInCostPerMT: Number(loadInCost),
                      loadOutCostPerMT: Number(loadOutCost),
                      gypsumLoadInCostPerMT: Number(gypsumLoadInCost),
                      gypsumLoadOutCostPerMT: Number(gypsumLoadOutCost),
                    });
                    toast.success('MD Salt & Gypsum Load In / Load Out costs updated');
                    reloadDashboard();
                  } catch (err) {
                    toast.error(getErrorMessage(err));
                  }
                }}
              >
                Save MD Cost
              </button>
            </div>
          </div>
        </div>

        {/* ── 4. Production Analytics & Area Breakdowns ── */}
        <div className="md-section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div className="md-section-title"><Factory size={16} /> Production Analytics &amp; Area Breakdowns ({histProductType === 'GYPSUM' ? 'Gypsum' : 'Salt'})</div>
          </div>
          <div className="flex-gap" style={{ alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-muted)' }}>Histogram Product:</span>
            <select
              className="form-select"
              style={{ width: 140 }}
              value={histProductType}
              onChange={(e) => {
                const nextType = e.target.value;
                setHistProductType(nextType);
                if (histArea) {
                  axiosClient.get(`/dashboard/md?areaLocation=${encodeURIComponent(histArea)}&productType=${nextType}`)
                    .then((res) => {
                      const ch = res.data?.data?.charts || {};
                      setAreaHistCharts({
                        monthlyComparison: ch.monthlyComparison || [],
                        yearlyProduction: ch.yearlyProduction || [],
                      });
                    })
                    .catch(() => {});
                }
              }}
            >
              <option value="SALT">Salt</option>
              <option value="GYPSUM">Gypsum</option>
            </select>
          </div>
        </div>

        <div className="grid-2 mb-4">
          <ProductionHistogramCard
            title={`Monthly ${histProductType === 'GYPSUM' ? 'Gypsum' : 'Salt'} (MT) & Cost Histogram`}
            data={monthlyHistogramData}
            xKey="MonthKey"
            isPreview={!hasRealMonthly}
            gradPrefix="monthlyHist"
            onOpen={() => navigate(histProductType === 'GYPSUM' ? '/gypsum' : '/salt-production')}
          />
          <ProductionHistogramCard
            title={`Yearly ${histProductType === 'GYPSUM' ? 'Gypsum' : 'Salt'} (MT) & Cost Histogram`}
            data={yearlyHistogramData}
            xKey="YearNum"
            isPreview={!hasRealYearly}
            gradPrefix="yearlyHist"
            onOpen={() => navigate(histProductType === 'GYPSUM' ? '/gypsum' : '/salt-production')}
          />
        </div>

        {/* Area-wise Monthly & Yearly Histogram */}
        <div className="card mb-4" style={{ padding: 14 }}>
          <div className="flex-gap mb-3" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="card-title">Area-wise Monthly &amp; Yearly Histogram ({histProductType === 'GYPSUM' ? 'Gypsum' : 'Salt'})</span>
            <select
              className="form-select"
              style={{ width: 'auto', minWidth: 180 }}
              value={histArea}
              onChange={(e) => {
                const area = e.target.value;
                setHistArea(area);
                if (!area) {
                  setAreaHistCharts({ monthlyComparison: [], yearlyProduction: [] });
                  return;
                }
                axiosClient.get(`/dashboard/md?areaLocation=${encodeURIComponent(area)}&productType=${histProductType}`)
                  .then((res) => {
                    const ch = res.data?.data?.charts || {};
                    setAreaHistCharts({
                      monthlyComparison: ch.monthlyComparison || [],
                      yearlyProduction: ch.yearlyProduction || [],
                    });
                  })
                  .catch(() => {});
              }}
            >
              <option value="">All Areas (Select Area)</option>
              {[...new Set([
                ...registeredAreas,
                ...(t.areaWiseProduction || []).map((a) => a.LocationCode).filter(Boolean),
              ])].map((code) => (
                <option key={code} value={code}>{code}</option>
              ))}
            </select>
          </div>
          <div className="grid-2">
            <ProductionHistogramCard
              title={`${histArea || 'All Areas'} — Monthly Histogram`}
              data={areaMonthlyHistogramData}
              xKey="MonthKey"
              isPreview={areaMonthlyHistogramData.some((r) => r.isVirtualPreview)}
              gradPrefix="areaMonthlyHist"
              onOpen={() => navigate('/salt-production')}
            />
            <ProductionHistogramCard
              title={`${histArea || 'All Areas'} — Yearly Histogram`}
              data={areaYearlyHistogramData}
              xKey="YearNum"
              isPreview={areaYearlyHistogramData.some((r) => r.isVirtualPreview)}
              gradPrefix="areaYearlyHist"
              onOpen={() => navigate('/salt-production')}
            />
          </div>
        </div>

        <div className="grid-2 mb-3" style={{ alignItems: 'start' }}>
          <div className="card">
            <div className="card-header">
              <span className="card-title">Area-wise &amp; Acre-wise Salt Production</span>
              <span style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>Click any row for Plot-wise Details</span>
            </div>
            <DataTable
              keyField="AreaLocation"
              rows={t.areaWiseProduction || []}
              emptyMessage="No area production recorded."
              onRowClick={(r) => openTableAreaAnalytics(r.AreaLocation)}
              columns={[
                {
                  key: 'AreaLocation',
                  label: 'Area',
                  render: (r) => (
                    <button
                      type="button"
                      className="dash-link-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        openTableAreaAnalytics(r.AreaLocation);
                      }}
                    >
                      {r.AreaLocation}
                    </button>
                  ),
                },
                { key: 'AreaAcres', label: 'Acres', align: 'right', render: (r) => formatNumber(r.AreaAcres, 0) },
                { key: 'SaltMT', label: 'Salt (MT)', align: 'right', render: (r) => formatNumber(r.SaltMT, 0) },
              ]}
            />
          </div>

          <div className="space-y-3">
            <MdPieCard
              title="Area-wise Salt Production (Pie Chart)"
              rows={(t.areaWiseProduction || []).map((a) => ({
                name: a.AreaLocation,
                metric: Number(a.SaltMT || 0),
                fallback: Number(a.AreaAcres || 1),
              }))}
              onSelect={(name) => openTableAreaAnalytics(name)}
            />
            <MdPieCard
              title="Area-wise Gypsum Production (Pie Chart)"
              rows={(t.areaWiseProduction || []).map((a) => ({
                name: a.AreaLocation,
                metric: Number(a.GypsumMT || 0),
                fallback: Number(a.AreaAcres || 1),
              }))}
              onSelect={(name) => openTableAreaAnalytics(name)}
            />
          </div>
        </div>
      </>

      {/* Area Table Click -> Area-wise, Plot-wise & Plot-wise Gypsum Pie Charts + Plot Details Table */}
      <Modal
        isOpen={Boolean(tableAreaModal)}
        onClose={() => { setTableAreaModal(null); setTableAreaPlots([]); }}
        title={tableAreaModal ? `${tableAreaModal} — Area, Plot & Gypsum Analytics` : 'Area Analytics'}
        wide
      >
        {tableAreaModal && (() => {
          const areaPieRows = (t.areaWiseProduction || []).map((a) => ({
            name: a.AreaLocation,
            metric: Number(a.SaltMT || 0),
            fallback: Number(a.AreaAcres || 1),
          }));
          const plotProdPieRows = tableAreaPlots.map((p) => ({
            name: p.PlotName,
            metric: Number(p.SaltMT || 0),
            fallback: Number(p.AreaAcres || (Number(p.PatthyCount || 0) + Number(p.TheppamCount || 0)) || 1),
          }));
          const plotGypsumPieRows = tableAreaPlots.map((p) => ({
            name: p.PlotName,
            metric: Number(p.GypsumMT || 0),
            fallback: Number(p.AreaAcres || Number(p.TheppamCount || 0) || 1),
          }));
          const plotTableRows = tableAreaPlots.map((p) => ({
            ...p,
            SaltVal: Number(p.SaltMT || 0),
            GypsumVal: Number(p.GypsumMT || 0),
          }));

          return (
            <div className="space-y-3">
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    setTableAreaModal(null);
                    setTableAreaPlots([]);
                    setAreaModal(true);
                  }}
                >
                  <Plus size={14} /> Add Area
                </button>
              </div>
              {tableAreaLoading ? (
                <div className="state-box-sm">Loading plot-wise production &amp; gypsum data...</div>
              ) : (
                <>
                  <div className="grid-2">
                    <MdPieCard
                      title={`${tableAreaModal} — Plot-wise Production`}
                      rows={plotProdPieRows}
                      metricLabel="MT"
                    />
                    <MdPieCard
                      title={`${tableAreaModal} — Plot-wise Gypsum`}
                      rows={plotGypsumPieRows}
                      metricLabel="MT"
                    />
                  </div>

                  <div className="card">
                    <div className="card-header">
                      <span className="card-title"><Factory size={14} /> {tableAreaModal} — Plot-wise Production &amp; Gypsum Details</span>
                    </div>
                    <div className="dash-table-scroll">
                      <DataTable
                        keyField="PlotId"
                        rows={plotTableRows}
                        emptyMessage="No plots found in this area."
                        columns={[
                          {
                            key: 'PlotName',
                            label: 'Plot',
                            render: (r) => <strong>{r.PlotName}</strong>,
                          },
                          { key: 'PatthyCount', label: 'Pathi', align: 'right', render: (r) => r.PatthyCount ?? 0 },
                          { key: 'TheppamCount', label: 'Thippam', align: 'right', render: (r) => r.TheppamCount ?? 0 },
                          { key: 'AreaAcres', label: 'Acres', align: 'right', render: (r) => formatNumber(r.AreaAcres, 0) },
                          { key: 'SaltVal', label: 'Salt Prod (MT)', align: 'right', render: (r) => formatNumber(r.SaltVal, 0) },
                          { key: 'GypsumVal', label: 'Gypsum (MT)', align: 'right', render: (r) => <strong>{formatNumber(r.GypsumVal, 0)}</strong> },
                        ]}
                      />
                    </div>
                  </div>
                </>
              )}
            </div>
          );
        })()}
      </Modal>

      <Modal isOpen={areaModal} onClose={() => setAreaModal(false)} title="Add New Area (MD)" narrow>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await axiosClient.post('/dashboard/md/add-area', { areaName: newArea.areaName, acres: Number(newArea.acres) });
              toast.success('Area added');
              setAreaModal(false);
              setNewArea({ areaName: '', acres: '10' });
              reloadDashboard();
              loadRegisteredAreas();
              areaSectionRef.current?.refresh?.();
            } catch (err) {
              toast.error(getErrorMessage(err));
            }
          }}
        >
          <div className="form-group mb-3">
            <label className="form-label">Area Name *</label>
            <input className="form-control" required placeholder="e.g. TSM-1" value={newArea.areaName} onChange={(e) => setNewArea({ ...newArea, areaName: e.target.value })} />
          </div>
          <div className="form-group mb-4">
            <label className="form-label">Initial Acres *</label>
            <input type="number" step="0.01" min="0.1" className="form-control" required value={newArea.acres} onChange={(e) => setNewArea({ ...newArea, acres: e.target.value })} />
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setAreaModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Area</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
