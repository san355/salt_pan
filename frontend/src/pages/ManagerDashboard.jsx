import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity, AlertTriangle, ArrowRight, CheckCircle2, CheckSquare,
  Droplets, Factory, Gauge, MapPin, Target, Users, UserX, Wrench,
} from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import KpiCard from '../components/KpiCard';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import DashboardAreaPlotSection from '../components/DashboardAreaPlotSection';
import { formatDate, formatDateTime, formatNumber } from '../utils/formatters';

export default function ManagerDashboard() {
  const navigate = useNavigate();
  const areaSectionRef = useRef(null);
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
      <PageHeader
        title="Operations Manager Dashboard"
        subtitle={`Period: ${data.startDate} to ${data.endDate}`}
        actions={
          <>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/pan-data')}>
              <MapPin size={15} /> Daily Pan Report
            </button>
            <button type="button" className="btn btn-teal" onClick={() => navigate('/approvals')}>
              <CheckSquare size={15} /> Open Verification Queue ({k.PendingVerifications})
            </button>
          </>
        }
      />

      <div className="kpi-grid">
        <KpiCard
          label="Assigned Plots & Pans"
          value={`${k.AssignedPlotsCount ?? 0} Plots · ${k.AssignedSaltpans ?? 0} Pans`}
          meta="Assigned by MD — open Daily Pan Reports"
          icon={MapPin}
          variant="navy"
          onClick={() => navigate('/pan-data')}
        />
        <KpiCard label="Daily Pan Reports (Today)" value={k.TodayPanReports ?? 0} meta={`Pending Review: ${k.PendingPanReviews ?? 0}`} icon={MapPin} variant="teal" onClick={() => navigate('/pan-data')} />
        <KpiCard label="Pending Verification" value={k.PendingVerifications} icon={CheckSquare} variant={k.PendingVerifications > 0 ? 'warning' : 'teal'} onClick={() => navigate('/approvals')} />
        <KpiCard label="Approved Reports" value={k.ApprovedReports} icon={CheckCircle2} variant="teal" onClick={() => navigate('/approvals')} />
        <KpiCard label="Rejected Reports" value={k.RejectedReports} icon={AlertTriangle} variant={k.RejectedReports > 0 ? 'danger' : 'teal'} onClick={() => navigate('/approvals')} />
        <KpiCard label="Monthly Salt Production" value={`${formatNumber(k.MonthlySaltMT, 2)} MT`} meta={`Today: ${formatNumber(k.TodaySaltMT, 2)} MT`} icon={Factory} variant="navy" onClick={() => navigate('/salt-production')} />
        <KpiCard label="Target Achievement" value={`${formatNumber(k.TargetAchievementPct, 1)}%`} meta={`Target: ${formatNumber(k.MonthlyTargetMT, 1)} MT`} icon={Target} onClick={() => navigate('/salt-production')} />
        <KpiCard label="Workers Present Today" value={k.WorkersPresentToday} icon={Users} variant="teal" onClick={() => navigate('/labour')} />
        <KpiCard label="Worker Absent (Today)" value={k.WorkersAbsentToday ?? 0} meta="Click to manage attendance & absence" icon={UserX} variant={(k.WorkersAbsentToday ?? 0) > 0 ? 'danger' : 'teal'} onClick={() => navigate('/labour')} />
        <KpiCard label="Water Management" value={`${formatNumber(k.TodayWaterSuppliedKL, 2)} KL`} meta={`Month: ${formatNumber(k.MonthlyWaterSuppliedKL, 2)} KL`} icon={Droplets} variant="teal" onClick={() => navigate('/water')} />
        <KpiCard label="Brine Monitoring" value={k.BrineReadingsToday ?? 0} meta={`Avg Density: ${formatNumber(k.AvgBrineDensityBe, 2)} °Bé`} icon={Gauge} variant="navy" onClick={() => navigate('/density')} />
        <KpiCard label="Gypsum" value={`${formatNumber(k.MonthlyGypsumMT, 2)} MT`} meta={`Today: ${formatNumber(k.TodayGypsumMT, 2)} MT`} icon={Activity} onClick={() => navigate('/gypsum')} />
      </div>

      <DashboardAreaPlotSection ref={areaSectionRef} />

      <div className="kpi-grid">
        <KpiCard label="Open Breakdowns" value={k.OpenBreakdowns} icon={Wrench} variant={k.OpenBreakdowns > 0 ? 'danger' : 'teal'} onClick={() => navigate('/machinery')} />
      </div>

      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title"><MapPin size={15} /> MD Assigned Plots &amp; Pans</span>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate('/pan-data')}>
            Open Pan Data <ArrowRight size={12} />
          </button>
        </div>
        <DataTable
          keyField="PlotId"
          rows={data.assignedPlots || []}
          emptyMessage="No plots assigned yet by MD in User Management."
          columns={[
            {
              key: 'LocationCode',
              label: 'Area',
              render: (r) => (
                <button
                  type="button"
                  className="dash-link-btn"
                  onClick={() => areaSectionRef.current?.openArea(r.LocationCode)}
                >
                  {r.LocationCode}
                </button>
              ),
            },
            {
              key: 'PlotName',
              label: 'Assigned Plot',
              render: (r) => (
                <button
                  type="button"
                  className="dash-link-btn"
                  onClick={() => areaSectionRef.current?.openPlot(r.LocationCode, r.PlotName, r.PlotId)}
                >
                  {r.PlotName}
                </button>
              ),
            },
            { key: 'PatthyCount', label: 'Patthy', align: 'center', render: (r) => r.PatthyCount ?? 0 },
            { key: 'TheppamCount', label: 'Theppam', align: 'center', render: (r) => r.TheppamCount ?? 0 },
            {
              key: 'Pans',
              label: 'Assigned Pans',
              render: (r) => {
                const pans = r.Pans || [];
                if (!pans.length) return '-';
                const preview = pans.slice(0, 6).map((p) => p.PanNumber).join(', ');
                return pans.length > 6 ? `${preview} (+${pans.length - 6} more)` : preview;
              },
            },
          ]}
        />
      </div>

      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Pending Verifications &amp; Correction Requests</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/approvals')}>Review &amp; Approve</button>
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

      <div className="grid-3">
        <div className="card" style={{ cursor: 'pointer' }} onClick={() => navigate('/water')}>
          <div className="card-header">
            <span className="card-title"><Droplets size={15} /> Water Management</span>
            <button type="button" className="btn btn-outline btn-sm" onClick={(e) => { e.stopPropagation(); navigate('/water'); }}>
              Open <ArrowRight size={12} />
            </button>
          </div>
          <DataTable
            keyField="WaterEntryId"
            rows={data.recentWaterEntries || []}
            emptyMessage="No water supply entries yet."
            columns={[
              { key: 'EntryDate', label: 'Date', render: (r) => formatDate(r.EntryDate) },
              { key: 'PanNumber', label: 'Pan' },
              { key: 'IntakeKL', label: 'Supplied (KL)', align: 'right', render: (r) => formatNumber(r.IntakeKL, 2) },
              { key: 'WaterLevelCm', label: 'Level (cm)', align: 'right', render: (r) => formatNumber(r.WaterLevelCm, 1) },
            ]}
          />
        </div>

        <div className="card" style={{ cursor: 'pointer' }} onClick={() => navigate('/density')}>
          <div className="card-header">
            <span className="card-title"><Gauge size={15} /> Brine Monitoring</span>
            <button type="button" className="btn btn-outline btn-sm" onClick={(e) => { e.stopPropagation(); navigate('/density'); }}>
              Open <ArrowRight size={12} />
            </button>
          </div>
          <DataTable
            keyField="ReadingId"
            rows={data.recentBrineReadings || []}
            emptyMessage="No brine readings recorded yet."
            columns={[
              { key: 'ReadingDate', label: 'Date', render: (r) => formatDate(r.ReadingDate) },
              { key: 'PanNumber', label: 'Pan' },
              { key: 'DensityBe', label: 'Density (°Bé)', align: 'right', render: (r) => formatNumber(r.DensityBe, 2) },
              { key: 'TemperatureC', label: 'Temp (°C)', align: 'right', render: (r) => r.TemperatureC != null ? formatNumber(r.TemperatureC, 1) : '-' },
            ]}
          />
        </div>

        <div className="card" style={{ cursor: 'pointer' }} onClick={() => navigate('/gypsum')}>
          <div className="card-header">
            <span className="card-title"><Activity size={15} /> Gypsum</span>
            <button type="button" className="btn btn-outline btn-sm" onClick={(e) => { e.stopPropagation(); navigate('/gypsum'); }}>
              Open <ArrowRight size={12} />
            </button>
          </div>
          <DataTable
            keyField="GypsumEntryId"
            rows={data.recentGypsumEntries || []}
            emptyMessage="No gypsum entries recorded yet."
            columns={[
              { key: 'EntryDate', label: 'Date', render: (r) => formatDate(r.EntryDate) },
              { key: 'PanNumber', label: 'Pan' },
              { key: 'CollectedQuantityMT', label: 'Collected (MT)', align: 'right', render: (r) => formatNumber(r.CollectedQuantityMT, 2) },
              { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
            ]}
          />
        </div>
      </div>
    </div>
  );
}
