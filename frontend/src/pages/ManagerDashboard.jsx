import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, CheckSquare, Factory, Target, Users, Wrench } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import KpiCard from '../components/KpiCard';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import { formatDate, formatDateTime, formatNumber } from '../utils/formatters';
import sbmLogo from '../assets/logo.png';

export default function ManagerDashboard() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    axiosClient.get('/dashboard/manager')
      .then((res) => setData(res.data.data))
      .catch((err) => setError(getErrorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="state-box">Loading Manager verification workspace...</div>;
  if (error) return <div className="alert-banner danger">{error}</div>;

  const k = data.kpis;

  return (
    <div>
      <div className="dashboard-logo-banner" style={{ justifyContent: 'center', position: 'relative', textAlign: 'center', padding: '14px 20px', marginBottom: 16 }}>
        <div className="dashboard-logo-banner-left" style={{ flexDirection: 'column', alignItems: 'center', gap: 6 }}>
          <img src={sbmLogo} alt="SBM Group of Companies" className="dashboard-logo" style={{ height: 54 }} />
          <div className="dashboard-logo-info" style={{ alignItems: 'center' }}>
            <span className="dashboard-logo-title">SBM SALTPAN ERP</span>
            <span className="dashboard-logo-tagline">Operations Management System</span>
          </div>
        </div>
        <span className="dashboard-logo-date" style={{ position: 'absolute', right: 18, top: 14 }}>{data.startDate} — {data.endDate}</span>
      </div>

      <PageHeader
        title="Operations Manager Dashboard"
        subtitle={`Period: ${data.startDate} to ${data.endDate}`}
        actions={
          <button type="button" className="btn btn-teal" onClick={() => navigate('/approvals')}>
            <CheckSquare size={15} /> Open Verification Queue ({k.PendingVerifications})
          </button>
        }
      />

      <div className="kpi-grid">
        <KpiCard label="Assigned Saltpans" value={k.AssignedSaltpans} icon={Factory} variant="navy" onClick={() => navigate('/reports')} />
        <KpiCard label="Pending Verification" value={k.PendingVerifications} icon={CheckSquare} variant={k.PendingVerifications > 0 ? 'warning' : 'teal'} onClick={() => navigate('/approvals')} />
        <KpiCard label="Approved Reports" value={k.ApprovedReports} icon={CheckCircle2} />
        <KpiCard label="Rejected Reports" value={k.RejectedReports} icon={AlertTriangle} variant={k.RejectedReports > 0 ? 'danger' : 'teal'} />
        <KpiCard label="Monthly Salt Production" value={`${formatNumber(k.MonthlySaltMT, 2)} MT`} meta={`Today: ${formatNumber(k.TodaySaltMT, 2)} MT`} icon={Factory} />
        <KpiCard label="Target Achievement" value={`${formatNumber(k.TargetAchievementPct, 1)}%`} meta={`Target: ${formatNumber(k.MonthlyTargetMT, 1)} MT`} icon={Target} onClick={() => navigate('/salt-production')} />
        <KpiCard label="Workers Present Today" value={k.WorkersPresentToday} icon={Users} onClick={() => navigate('/labour')} />
        <KpiCard label="Open Breakdowns" value={k.OpenBreakdowns} icon={Wrench} variant={k.OpenBreakdowns > 0 ? 'danger' : 'teal'} onClick={() => navigate('/machinery')} />
      </div>

      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Pending Verifications & Correction Requests</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/approvals')}>Review & Approve</button>
        </div>
        <DataTable
          keyField="ApprovalId"
          rows={data.pendingQueue}
          emptyMessage="All submissions are verified."
          columns={[
            { key: 'ModuleName', label: 'Module' },
            { key: 'PanNumber', label: 'Saltpan', render: (r) => r.PanNumber ? `${r.PanNumber} (${r.PanName})` : 'Common' },
            { key: 'SubmittedByName', label: 'Submitted By' },
            { key: 'SubmittedAt', label: 'Submitted At', render: (r) => formatDateTime(r.SubmittedAt) },
            { key: 'SaltProductionMT', label: 'Salt (MT)', align: 'right', render: (r) => r.SaltProductionMT !== null ? formatNumber(r.SaltProductionMT, 2) : '-' },
            { key: 'CurrentStatus', label: 'Status', render: (r) => <StatusBadge status={r.CurrentStatus} /> },
          ]}
        />
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header"><span className="card-title">Saltpan Performance (Month-to-Date)</span></div>
          <DataTable
            keyField="SaltpanId"
            rows={data.panPerformance}
            columns={[
              { key: 'PanNumber', label: 'Pan' },
              { key: 'SaltProducedMT', label: 'Salt (MT)', align: 'right', render: (r) => formatNumber(r.SaltProducedMT, 2) },
              { key: 'GypsumCollectedMT', label: 'Gypsum (MT)', align: 'right', render: (r) => formatNumber(r.GypsumCollectedMT, 2) },
              { key: 'MonthlySaltTargetMT', label: 'Target (MT)', align: 'right', render: (r) => formatNumber(r.MonthlySaltTargetMT, 1) },
              { key: 'TargetAchievementPct', label: 'Achieve %', align: 'right', render: (r) => `${formatNumber(r.TargetAchievementPct, 1)}%` },
            ]}
          />
        </div>

        <div className="card">
          <div className="card-header"><span className="card-title">Operational Exceptions (Density & Breakdowns)</span></div>
          <DataTable
            keyField="ReadingId"
            rows={data.abnormalDensityExceptions}
            emptyMessage="No abnormal density readings in period."
            columns={[
              { key: 'ReadingDate', label: 'Date', render: (r) => formatDate(r.ReadingDate) },
              { key: 'PanNumber', label: 'Pan' },
              { key: 'DensityBe', label: 'Density (°Bé)', align: 'right', render: (r) => formatNumber(r.DensityBe, 2) },
              { key: 'WaterLevelCm', label: 'Level (cm)', align: 'right', render: (r) => formatNumber(r.WaterLevelCm, 1) },
            ]}
          />
        </div>
      </div>

    </div>
  );
}
