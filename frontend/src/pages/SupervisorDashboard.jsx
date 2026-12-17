import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, Bell, Factory, Gauge, Plus, Users, Wrench } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import KpiCard from '../components/KpiCard';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import DashboardAreaPlotSection from '../components/DashboardAreaPlotSection';
import { formatDate, formatNumber } from '../utils/formatters';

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

  const k = data.kpis || {};

  return (
    <div>
      <PageHeader
        title="Supervisor Operations Panel"
        subtitle={`Operational overview for ${data.today} — Maintenance, Alerts & Reminders`}
        actions={
          <>
            <button type="button" className="btn btn-teal" onClick={() => navigate('/pan-data')}>
              <Plus size={15} /> Daily Pan Reports
            </button>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/machinery')}>
              <Wrench size={15} /> Machinery
            </button>
            <button type="button" className="btn btn-outline" onClick={() => navigate('/plot-entries')}>
              <Bell size={15} /> Alerts &amp; Reminder
            </button>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/labour?tab=permissions')}>
              <Plus size={15} /> Request Worker Permission
            </button>
          </>
        }
      />

      <div className="kpi-grid">
        <KpiCard label="Today's Salt Production" value={`${formatNumber(k.TodaySaltMT, 2)} MT`} icon={Factory} onClick={() => navigate('/salt-production')} />
        <KpiCard label="Today's Gypsum Collected" value={`${formatNumber(k.TodayGypsumMT, 2)} MT`} icon={Activity} onClick={() => navigate('/gypsum')} />
        <KpiCard label="Avg Brine Density Today" value={`${formatNumber(k.AvgDensityToday, 2)} °Bé`} icon={Gauge} onClick={() => navigate('/density')} />
        <KpiCard label="Workers Present Today" value={k.WorkersPresentToday ?? 0} icon={Users} onClick={() => navigate('/labour')} />
        <KpiCard
          label="Maintenance & Repairs"
          value={k.MaintenanceCount ?? 0}
          icon={Wrench}
          variant={(k.MaintenanceCount ?? 0) > 0 ? 'warning' : 'teal'}
          onClick={() => navigate('/machinery')}
        />
        <KpiCard
          label="Alerts & Reminders"
          value={k.AlertsRemindersCount ?? 0}
          icon={Bell}
          variant={(k.AlertsRemindersCount ?? 0) > 0 ? 'danger' : 'teal'}
          onClick={() => navigate('/plot-entries')}
        />
      </div>

      <DashboardAreaPlotSection />

      <div className="grid-2">
        <div className="card" style={{ cursor: 'pointer' }} onClick={() => navigate('/machinery')}>
          <div className="card-header">
            <span className="card-title"><Wrench size={15} /> Maintenance &amp; Machinery Issues</span>
            <button type="button" className="btn btn-outline btn-sm" onClick={(e) => { e.stopPropagation(); navigate('/machinery'); }}>
              Open Machinery
            </button>
          </div>
          <DataTable
            keyField="Key"
            rows={data.maintenanceItems || []}
            emptyMessage="No active machinery issues or pending maintenance."
            columns={[
              { key: 'Date', label: 'Date', render: (r) => (r.Date ? formatDate(r.Date) : '-') },
              { key: 'Type', label: 'Type' },
              { key: 'ItemName', label: 'Machine / Equipment' },
              { key: 'Details', label: 'Issue / Details' },
              { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
            ]}
          />
        </div>

        <div className="card" style={{ cursor: 'pointer' }} onClick={() => navigate('/plot-entries')}>
          <div className="card-header">
            <span className="card-title"><Bell size={15} /> Alerts &amp; Reminders</span>
            <button type="button" className="btn btn-outline btn-sm" onClick={(e) => { e.stopPropagation(); navigate('/plot-entries'); }}>
              Open All
            </button>
          </div>
          <DataTable
            keyField="Key"
            rows={data.alertReminders || []}
            emptyMessage="No pending alerts or harvest reminders."
            columns={[
              { key: 'Date', label: 'Date', render: (r) => (r.Date ? formatDate(r.Date) : '-') },
              { key: 'Category', label: 'Type' },
              { key: 'Title', label: 'Title' },
              { key: 'Message', label: 'Details' },
              { key: 'Severity', label: 'Level', render: (r) => <StatusBadge status={r.Severity === 'CRITICAL' ? 'BREAKDOWN' : (r.Severity === 'WARNING' ? 'UNDER_MAINTENANCE' : 'ACTIVE')} /> },
            ]}
          />
        </div>
      </div>
    </div>
  );
}
