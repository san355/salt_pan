import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, AlertTriangle, ClipboardList, Droplets, Factory, Gauge, Plus, Users, Wrench } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import KpiCard from '../components/KpiCard';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import { formatDate, formatNumber } from '../utils/formatters';
import sbmLogo from '../assets/logo.png';

export default function SupervisorDashboard() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    axiosClient.get('/dashboard/supervisor')
      .then((res) => setData(res.data.data))
      .catch((err) => setError(getErrorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="state-box">Loading Supervisor operational panel...</div>;
  if (error) return <div className="alert-banner danger">{error}</div>;

  const k = data.kpis;

  return (
    <div>
      {/* ── Centered Top SBM Logo Banner ── */}
      <div className="dashboard-logo-banner" style={{ justifyContent: 'center', position: 'relative', textAlign: 'center', padding: '14px 20px', marginBottom: 16 }}>
        <div className="dashboard-logo-banner-left" style={{ flexDirection: 'column', alignItems: 'center', gap: 6 }}>
          <img src={sbmLogo} alt="SBM Group of Companies" className="dashboard-logo" style={{ height: 54 }} />
          <div className="dashboard-logo-info" style={{ alignItems: 'center' }}>
            <span className="dashboard-logo-title">SBM SALTPAN ERP</span>
            <span className="dashboard-logo-tagline">Operations Management System</span>
          </div>
        </div>
        <span className="dashboard-logo-date" style={{ position: 'absolute', right: 18, top: 14 }}>{data.today}</span>
      </div>

      <PageHeader
        title="Supervisor Operations Panel"
        subtitle={`Operational overview for ${data.today} — Assigned Saltpans (${data.assignedSaltpans.length})`}
        actions={
          <>
            <button type="button" className="btn btn-teal" onClick={() => navigate('/pan-data')}>
              <Plus size={15} /> Daily Pan Reports
            </button>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/machinery')}>
              <Wrench size={15} /> Machinery
            </button>
            <button type="button" className="btn btn-outline" onClick={() => navigate('/water')}>
              <Droplets size={15} /> Water Transfer
            </button>
            <button type="button" className="btn btn-outline" onClick={() => navigate('/density')}>
              <Gauge size={15} /> Density Reading
            </button>
          </>
        }
      />

      <div className="kpi-grid">
        <KpiCard label="Today's Salt Production" value={`${formatNumber(k.TodaySaltMT, 2)} MT`} icon={Factory} onClick={() => navigate('/salt-production')} />
        <KpiCard label="Today's Gypsum Collected" value={`${formatNumber(k.TodayGypsumMT, 2)} MT`} icon={Activity} onClick={() => navigate('/gypsum')} />
        <KpiCard label="Avg Brine Density Today" value={`${formatNumber(k.AvgDensityToday, 2)} °Bé`} icon={Gauge} onClick={() => navigate('/density')} />
        <KpiCard label="Workers Present Today" value={k.WorkersPresentToday} icon={Users} onClick={() => navigate('/labour')} />
        <KpiCard label="Pending Submissions" value={k.PendingSubmissions} icon={ClipboardList} variant="navy" onClick={() => navigate('/daily-entries')} />
        <KpiCard label="Rejected Entries" value={k.RejectedEntries} icon={AlertTriangle} variant={k.RejectedEntries > 0 ? 'danger' : 'teal'} onClick={() => navigate('/daily-entries')} />
      </div>

      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Assigned Saltpans & Today&apos;s Entry Status</span>
        </div>
        <DataTable
          keyField="SaltpanId"
          rows={data.assignedSaltpans}
          columns={[
            { key: 'PanNumber', label: 'Pan Code' },
            { key: 'PanName', label: 'Saltpan Name' },
            { key: 'PanType', label: 'Type' },
            { key: 'AreaAcres', label: 'Area (Acres / Ha)', render: (r) => `${formatNumber(r.AreaAcres, 2)} ac / ${formatNumber(r.AreaHectares, 2)} ha` },
            { key: 'CurrentWaterLevelCm', label: 'Water Level (cm)', align: 'right', render: (r) => formatNumber(r.CurrentWaterLevelCm, 1) },
            { key: 'Status', label: 'Pan Status', render: (r) => <StatusBadge status={r.Status} /> },
            { key: 'TodayEntryStatus', label: "Today's Report", render: (r) => r.TodayEntryStatus ? <StatusBadge status={r.TodayEntryStatus} /> : <span className="text-muted">Not Entered</span> },
          ]}
        />
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <span className="card-title">Recent Daily Reports</span>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate('/daily-entries')}>Open All</button>
          </div>
          <DataTable
            keyField="DailyEntryId"
            rows={data.recentActivity}
            columns={[
              { key: 'EntryDate', label: 'Date', render: (r) => formatDate(r.EntryDate) },
              { key: 'PanNumber', label: 'Pan' },
              { key: 'SaltProductionMT', label: 'Salt (MT)', align: 'right', render: (r) => formatNumber(r.SaltProductionMT, 2) },
              { key: 'GypsumCollectedMT', label: 'Gypsum (MT)', align: 'right', render: (r) => formatNumber(r.GypsumCollectedMT, 2) },
              { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
            ]}
          />
        </div>

        <div className="card">
          <div className="card-header">
            <span className="card-title">Recent Density Readings & Maintenance Alerts</span>
          </div>
          <DataTable
            keyField="ReadingId"
            rows={data.recentDensityReadings}
            columns={[
              { key: 'ReadingDate', label: 'Date', render: (r) => formatDate(r.ReadingDate) },
              { key: 'PanNumber', label: 'Pan' },
              { key: 'DensityBe', label: 'Density (°Bé)', align: 'right', render: (r) => formatNumber(r.DensityBe, 2) },
              { key: 'WaterLevelCm', label: 'Level (cm)', align: 'right', render: (r) => formatNumber(r.WaterLevelCm, 1) },
              { key: 'IsAbnormal', label: 'Flag', render: (r) => r.IsAbnormal ? <StatusBadge status="BREAKDOWN" /> : <StatusBadge status="ACTIVE" /> },
            ]}
          />
          {data.maintenanceAlerts.length > 0 && (
            <div className="card-body" style={{ borderTop: '1px solid var(--color-border)' }}>
              <strong style={{ fontSize: 13 }}>Active Equipment Breakdowns</strong>
              <ul style={{ margin: '8px 0 0 18px', padding: 0, fontSize: 12.5 }}>
                {data.maintenanceAlerts.map((m) => (
                  <li key={m.BreakdownId}>
                    <strong>{m.EquipmentCode}</strong> ({m.EquipmentName}): {m.ProblemDescription} [{m.Severity}]
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

    </div>
  );
}
