import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart,
  Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { Activity, AlertTriangle, CheckSquare, Factory, IndianRupee, Layers, Users } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import KpiCard from '../components/KpiCard';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import { formatCurrency, formatDate, formatNumber, monthStartIso, todayIso } from '../utils/formatters';
import { formatPanLabel } from '../utils/panDisplay';
import sbmLogo from '../assets/logo.png';

const CHART_COLORS = ['#0f2942', '#0d6e6e', '#2563eb', '#d97706', '#dc2626', '#4f46e5', '#059669'];

export default function MdDashboard() {
  const navigate = useNavigate();
  const [filters, setFilters] = useState({
    startDate: monthStartIso(),
    endDate: todayIso(),
    saltpanId: '',
    productId: '',
    supervisorId: '',
    status: '',
  });
  const [masters, setMasters] = useState({ saltpans: [], products: [], supervisors: [] });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([
      axiosClient.get('/saltpans?limit=100'),
      axiosClient.get('/products?limit=50'),
      axiosClient.get('/users?role=SUPERVISOR&limit=50'),
    ]).then(([pRes, prRes, uRes]) => {
      setMasters({
        saltpans: pRes.data.data || [],
        products: prRes.data.data || [],
        supervisors: uRes.data.data || [],
      });
    }).catch(() => {});
  }, []);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      Object.entries(filters).forEach(([k, v]) => {
        if (v) params.set(k, v);
      });
      const res = await axiosClient.get(`/dashboard/md?${params.toString()}`);
      setData(res.data.data);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const k = data?.kpis || {};
  const c = data?.charts || {};
  const t = data?.tables || {};

  return (
    <div>
      {/* ── Compact inline logo banner ── */}
      <div className="dashboard-logo-banner">
        <div className="dashboard-logo-banner-left">
          <img src={sbmLogo} alt="SBM Group of Companies" className="dashboard-logo" />
          <div className="dashboard-logo-info">
            <span className="dashboard-logo-title">SBM SALTPAN ERP</span>
            <span className="dashboard-logo-tagline">MD Executive Dashboard</span>
          </div>
        </div>
        <span className="dashboard-logo-date">{filters.startDate} — {filters.endDate}</span>
      </div>

      <PageHeader
        title="Managing Director — Executive Dashboard"
        subtitle="Consolidated SBM Group Saltpan Operations, Production, Stock & Financial Overview"
        actions={
          <>
            <button type="button" className="btn btn-outline" onClick={() => navigate('/exceptions')}>
              <AlertTriangle size={15} /> View Exceptions
            </button>
            <button type="button" className="btn btn-teal" onClick={() => navigate('/reports')}>
              Download Management Reports
            </button>
          </>
        }
      />

      <div className="filter-bar">
        <div className="form-group">
          <label className="form-label">From Date</label>
          <input type="date" className="form-control" value={filters.startDate} onChange={(e) => setFilters((f) => ({ ...f, startDate: e.target.value }))} />
        </div>
        <div className="form-group">
          <label className="form-label">To Date</label>
          <input type="date" className="form-control" value={filters.endDate} onChange={(e) => setFilters((f) => ({ ...f, endDate: e.target.value }))} />
        </div>
        <div className="form-group">
          <label className="form-label">Saltpan</label>
          <select className="form-control" value={filters.saltpanId} onChange={(e) => setFilters((f) => ({ ...f, saltpanId: e.target.value }))}>
            <option value="">All Saltpans</option>
            {masters.saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">Product</label>
          <select className="form-control" value={filters.productId} onChange={(e) => setFilters((f) => ({ ...f, productId: e.target.value }))}>
            <option value="">All Products</option>
            {masters.products.map((p) => <option key={p.ProductId} value={p.ProductId}>{p.ProductName}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">Supervisor</label>
          <select className="form-control" value={filters.supervisorId} onChange={(e) => setFilters((f) => ({ ...f, supervisorId: e.target.value }))}>
            <option value="">All Supervisors</option>
            {masters.supervisors.map((u) => <option key={u.UserId} value={u.UserId}>{u.FullName}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">Report Status</label>
          <select className="form-control" value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}>
            <option value="">All Statuses</option>
            <option value="SUBMITTED">Submitted</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="CORRECTION_REQUESTED">Correction Requested</option>
          </select>
        </div>
      </div>

      {error && <div className="alert-banner danger">{error}</div>}
      {loading && !data ? (
        <div className="state-box">Querying SQL Server 2022 metrics...</div>
      ) : (
        <>
          <div className="kpi-grid">
            <KpiCard label="Total / Active Saltpans" value={`${k.ActiveSaltpans ?? 0} / ${k.TotalSaltpans ?? 0}`} icon={Layers} variant="navy" onClick={() => navigate('/reports')} />
            <KpiCard label="Today's Salt Production" value={`${formatNumber(k.TodaySaltProductionMT, 2)} MT`} icon={Factory} onClick={() => navigate('/salt-production')} />
            <KpiCard label="Period Salt Production" value={`${formatNumber(k.MonthlySaltProductionMT, 2)} MT`} icon={Factory} onClick={() => navigate('/salt-production')} />
            <KpiCard label="Today's Gypsum Collection" value={`${formatNumber(k.TodayGypsumMT, 2)} MT`} icon={Activity} onClick={() => navigate('/gypsum')} />
            <KpiCard label="Period Gypsum Collection" value={`${formatNumber(k.MonthlyGypsumMT, 2)} MT`} icon={Activity} onClick={() => navigate('/gypsum')} />
            <KpiCard label="Operating Expenses" value={formatCurrency(k.OperatingExpenses)} icon={IndianRupee} variant="navy" onClick={() => navigate('/expenses')} />
            <KpiCard label="Production Cost / MT" value={formatCurrency(k.ProductionCostPerMT)} meta="Based on relevant production expenses" icon={IndianRupee} onClick={() => navigate('/expenses')} />
            <KpiCard label="Workers Present Today" value={k.WorkersPresentToday ?? 0} icon={Users} onClick={() => navigate('/labour')} />
            <KpiCard label="Pending Supervisor Reports" value={k.PendingApprovals ?? 0} icon={CheckSquare} variant={(k.PendingApprovals ?? 0) > 0 ? 'warning' : 'teal'} onClick={() => navigate('/reports')} />
          </div>

          {/* Charts Grid */}
          <div className="grid-2 mb-4">
            <div className="card">
              <div className="card-header"><span className="card-title">Daily Salt Production Trend (MT)</span></div>
              <div className="card-body chart-box">
                <ResponsiveContainer>
                  <LineChart data={c.dailySaltTrend || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="Date" />
                    <YAxis />
                    <Tooltip />
                    <Legend />
                    <Line type="monotone" dataKey="SaltMT" name="Produced (MT)" stroke="#0f2942" strokeWidth={2} />
                    <Line type="monotone" dataKey="HarvestedMT" name="Harvested (MT)" stroke="#0d6e6e" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card">
              <div className="card-header"><span className="card-title">Monthly Salt Production Comparison (MT)</span></div>
              <div className="card-body chart-box">
                <ResponsiveContainer>
                  <BarChart data={c.monthlyComparison || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="MonthKey" />
                    <YAxis />
                    <Tooltip />
                    <Bar dataKey="SaltMT" name="Salt (MT)" fill="#0f2942" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card">
              <div className="card-header"><span className="card-title">Target vs Actual Salt Production by Pan (MT)</span></div>
              <div className="card-body chart-box">
                <ResponsiveContainer>
                  <BarChart data={c.targetVsActual || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="PanNumber" />
                    <YAxis />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="TargetMT" name="Target (MT)" fill="#94a3b8" />
                    <Bar dataKey="ActualMT" name="Actual (MT)" fill="#0d6e6e" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card">
              <div className="card-header"><span className="card-title">Gypsum Formation & Collection Trend (MT)</span></div>
              <div className="card-body chart-box">
                <ResponsiveContainer>
                  <LineChart data={c.gypsumTrend || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="Date" />
                    <YAxis />
                    <Tooltip />
                    <Legend />
                    <Line type="monotone" dataKey="FormationMT" name="Formation (MT)" stroke="#2563eb" strokeWidth={2} />
                    <Line type="monotone" dataKey="CollectedMT" name="Collected (MT)" stroke="#0d6e6e" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card">
              <div className="card-header"><span className="card-title">Pan-wise Water Utilization (KL)</span></div>
              <div className="card-body chart-box">
                <ResponsiveContainer>
                  <BarChart data={c.waterUtilization || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="PanNumber" />
                    <YAxis />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="TotalReceivedKL" name="Received (KL)" fill="#0d6e6e" />
                    <Bar dataKey="TotalTransferredOutKL" name="Outflow (KL)" fill="#0f2942" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card">
              <div className="card-header"><span className="card-title">Brine Density Trends (°Bé)</span></div>
              <div className="card-body chart-box">
                <ResponsiveContainer>
                  <LineChart data={c.densityTrends || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="Date" />
                    <YAxis />
                    <Tooltip />
                    <Legend />
                    <Line type="monotone" dataKey="AvgDensityBe" name="Avg °Bé" stroke="#0d6e6e" strokeWidth={2} />
                    <Line type="monotone" dataKey="MaxDensityBe" name="Max °Bé" stroke="#d97706" strokeWidth={1.5} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card">
              <div className="card-header"><span className="card-title">Labour Wage Expenses (INR)</span></div>
              <div className="card-body chart-box">
                <ResponsiveContainer>
                  <BarChart data={c.labourExpenses || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="Date" />
                    <YAxis />
                    <Tooltip />
                    <Bar dataKey="WageAmount" name="Wages (INR)" fill="#0f2942" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card">
              <div className="card-header"><span className="card-title">Operating Expenses by Category (INR)</span></div>
              <div className="card-body chart-box">
                <ResponsiveContainer>
                  <PieChart>
                    <Pie
                      data={(c.operatingExpensesByCategory || []).filter((x) => Number(x.Amount) > 0)}
                      dataKey="Amount"
                      nameKey="CategoryName"
                      cx="50%"
                      cy="50%"
                      outerRadius={85}
                      label
                    >
                      {(c.operatingExpensesByCategory || []).map((entry, idx) => (
                        <Cell key={entry.CategoryName} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card" style={{ gridColumn: '1 / -1' }}>
              <div className="card-header"><span className="card-title">Stock vs Period Dispatch Comparison (MT)</span></div>
              <div className="card-body chart-box">
                <ResponsiveContainer>
                  <BarChart data={c.stockAndDispatch || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="ProductName" />
                    <YAxis />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="ClosingStockMT" name="Closing Stock (MT)" fill="#0d6e6e" />
                    <Bar dataKey="DispatchedMT" name="Dispatched (MT)" fill="#0f2942" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Tables */}
          <div className="grid-2 mb-4">
            <div className="card">
              <div className="card-header"><span className="card-title">Saltpan Performance Summary</span></div>
              <DataTable
                keyField="SaltpanId"
                rows={t.saltpanPerformance || []}
                columns={[
                  { key: 'PanNumber', label: 'Pan' },
                  { key: 'PanName', label: 'Name' },
                  { key: 'SaltProducedMT', label: 'Salt (MT)', align: 'right', render: (r) => formatNumber(r.SaltProducedMT, 2) },
                  { key: 'GypsumCollectedMT', label: 'Gypsum (MT)', align: 'right', render: (r) => formatNumber(r.GypsumCollectedMT, 2) },
                  { key: 'TargetAchievementPct', label: 'Target %', align: 'right', render: (r) => `${formatNumber(r.TargetAchievementPct, 1)}%` },
                ]}
              />
            </div>

            <div className="card">
              <div className="card-header">
                <span className="card-title">Recent Daily Reports</span>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate('/daily-entries')}>View All</button>
              </div>
              <DataTable
                keyField="DailyEntryId"
                rows={t.recentDailyReports || []}
                columns={[
                  { key: 'EntryDate', label: 'Date', render: (r) => formatDate(r.EntryDate) },
                  { key: 'PanNumber', label: 'Pan' },
                  { key: 'SupervisorName', label: 'Supervisor' },
                  { key: 'SaltProductionMT', label: 'Salt (MT)', align: 'right', render: (r) => formatNumber(r.SaltProductionMT, 2) },
                  { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
                ]}
              />
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <div className="card-header">
                <span className="card-title">Pending Approvals & Low Stock Alerts</span>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate('/approvals')}>Approvals</button>
              </div>
              <DataTable
                keyField="ApprovalId"
                rows={t.pendingApprovals || []}
                emptyMessage="No pending approvals."
                columns={[
                  { key: 'ModuleName', label: 'Module' },
                  { key: 'PanNumber', label: 'Pan', render: (r) => r.PanNumber || 'Common' },
                  { key: 'SubmittedByName', label: 'Submitted By' },
                  { key: 'CurrentStatus', label: 'Status', render: (r) => <StatusBadge status={r.CurrentStatus} /> },
                ]}
              />
              {(t.lowStockAlerts || []).length > 0 && (
                <div className="card-body" style={{ borderTop: '1px solid var(--color-border)' }}>
                  <strong className="text-danger">Low Stock Alerts:</strong>
                  <ul style={{ margin: '6px 0 0 18px', fontSize: 13 }}>
                    {t.lowStockAlerts.map((ls) => (
                      <li key={ls.ProductId}>{ls.ProductName}: {formatNumber(ls.ClosingStockMT, 2)} {ls.Unit} (reorder: {ls.ReorderLevelMT})</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="card">
              <div className="card-header">
                <span className="card-title">Machinery Breakdowns & Operational Exceptions</span>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate('/machinery')}>Machinery</button>
              </div>
              <DataTable
                keyField="BreakdownId"
                rows={t.machineryBreakdowns || []}
                emptyMessage="No open breakdowns."
                columns={[
                  { key: 'EquipmentCode', label: 'Equipment' },
                  { key: 'ProblemDescription', label: 'Issue' },
                  { key: 'Severity', label: 'Severity', render: (r) => <StatusBadge status={r.Severity} /> },
                  { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
                ]}
              />
            </div>
          </div>

        </>
      )}
    </div>
  );
}
