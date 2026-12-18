import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity, AlertTriangle, ArrowRight, Check, CheckCircle2, CheckSquare,
  Factory, MapPin, Users, UserX, Wrench, X,
} from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import KpiCard from '../components/KpiCard';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import DashboardAreaPlotSection from '../components/DashboardAreaPlotSection';
import { formatDate, formatDateTime, formatNumber } from '../utils/formatters';

export default function ManagerDashboard() {
  const navigate = useNavigate();
  const areaSectionRef = useRef(null);
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);
  const [reviewingId, setReviewingId] = useState(null);
  const [remarksMap, setRemarksMap] = useState({});

  useEffect(() => {
    let active = true;
    axiosClient.get('/dashboard/manager')
      .then((res) => {
        if (active) {
          setData(res.data.data);
          setError('');
        }
      })
      .catch((err) => {
        if (active) setError(getErrorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [refreshTick]);

  const handlePermissionReview = async (row, action) => {
    if (reviewingId) return;
    setReviewingId(row.RequestId);
    try {
      await axiosClient.post(`/labour/permission-requests/${row.RequestId}/review`, {
        action,
        managerRemarks: remarksMap[row.RequestId] || '',
      });
      toast.success(`Worker permission request ${action.toLowerCase()}`);
      setRefreshTick((t) => t + 1);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setReviewingId(null);
    }
  };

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
          value={`${k.AssignedPlotsCount ?? 0} Plots | ${k.AssignedSaltpans ?? 0} Pans`}
          meta="Assigned by MD — open Daily Pan Reports"
          icon={MapPin}
          variant="navy"
          onClick={() => navigate('/pan-data')}
        />
        <KpiCard label="Daily Pan Reports (Today)" value={k.TodayPanReports ?? 0} meta={`Pending Review: ${k.PendingPanReviews ?? 0}`} icon={MapPin} variant="teal" onClick={() => navigate('/pan-data')} />
        <KpiCard label="Pending Verification" value={k.PendingVerifications} icon={CheckSquare} variant={k.PendingVerifications > 0 ? 'warning' : 'teal'} onClick={() => navigate('/approvals')} />
        <KpiCard label="Approved Reports" value={k.ApprovedReports} icon={CheckCircle2} variant="teal" onClick={() => navigate('/approvals')} />
        <KpiCard label="Rejected Reports" value={k.RejectedReports} icon={AlertTriangle} variant={k.RejectedReports > 0 ? 'danger' : 'teal'} onClick={() => navigate('/approvals')} />
        <KpiCard label="Monthly Salt Production" value={`${formatNumber(k.MonthlySaltMT, 0)} MT`} meta={`Today: ${formatNumber(k.TodaySaltMT, 0)} MT`} icon={Factory} variant="navy" onClick={() => navigate('/salt-production')} />
        <KpiCard label="Workers Present Today" value={k.WorkersPresentToday} icon={Users} variant="teal" onClick={() => navigate('/labour')} />
        <KpiCard label="Worker Absent (Today)" value={k.WorkersAbsentToday ?? 0} meta="Click to manage attendance & absence" icon={UserX} variant={(k.WorkersAbsentToday ?? 0) > 0 ? 'danger' : 'teal'} onClick={() => navigate('/labour')} />
        <KpiCard label="Gypsum" value={`${formatNumber(k.MonthlyGypsumMT, 0)} MT`} meta={`Today: ${formatNumber(k.TodayGypsumMT, 0)} MT`} icon={Activity} onClick={() => navigate('/gypsum')} />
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
          emptyMessage="No plots assigned yet by MD in Master Form."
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
          ]}
        />
      </div>

      {(k.PendingWorkerPermissionsCount || 0) > 0 && (
        <div className="alert-banner danger mb-4">
          <AlertTriangle size={18} />
          <span>
            <strong>{k.PendingWorkerPermissionsCount} Supervisor Worker Permission Request(s)</strong> pending your approval (extra workers needed with photo proof &amp; reason).
          </span>
        </div>
      )}

      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Supervisor Worker Permission Requests (Approval Needed)</span>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate('/labour?tab=permissions')}>
            Open Permission Log
          </button>
        </div>
        <DataTable
          keyField="RequestId"
          rows={data.pendingWorkerPermissions || []}
          emptyMessage="No pending worker permission requests from supervisors."
          columns={[
            { key: 'RequestDate', label: 'Date', render: (r) => formatDate(r.RequestDate) },
            { key: 'RequestedByName', label: 'Supervisor' },
            { key: 'AreaLocation', label: 'Area / Pan', render: (r) => `${r.AreaLocation || r.Location || '-'}${r.PanNumber ? ` / ${r.PanNumber}` : ''}` },
            { key: 'RequestedWorkersCount', label: 'Workers Needed', align: 'right', render: (r) => <strong>{r.RequestedWorkersCount}</strong> },
            { key: 'Reason', label: 'Reason' },
            {
              key: 'ProofPhotoUrl',
              label: 'Photo Proof',
              render: (r) => r.ProofPhotoUrl
                ? <a href={r.ProofPhotoUrl} target="_blank" rel="noreferrer" className="btn btn-outline btn-sm">View Photo</a>
                : '-',
            },
            {
              key: 'Remarks',
              label: 'Manager Remarks',
              render: (r) => (
                <input
                  type="text"
                  className="form-control"
                  style={{ minWidth: 140 }}
                  placeholder="Optional remark"
                  value={remarksMap[r.RequestId] || ''}
                  onChange={(e) => setRemarksMap((m) => ({ ...m, [r.RequestId]: e.target.value }))}
                />
              ),
            },
            {
              key: 'Actions',
              label: 'Decision',
              render: (r) => (
                <div className="flex-gap">
                  <button
                    type="button"
                    className="btn btn-success btn-sm"
                    disabled={reviewingId === r.RequestId}
                    onClick={() => handlePermissionReview(r, 'APPROVED')}
                  >
                    <Check size={14} /> Approve
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={reviewingId === r.RequestId}
                    onClick={() => handlePermissionReview(r, 'REJECTED')}
                  >
                    <X size={14} /> Reject
                  </button>
                </div>
              ),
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
            { key: 'SaltProductionMT', label: 'Salt (MT)', align: 'right', render: (r) => r.SaltProductionMT !== null ? formatNumber(r.SaltProductionMT, 0) : '-' },
            { key: 'CurrentStatus', label: 'Status', render: (r) => <StatusBadge status={r.CurrentStatus} /> },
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
            { key: 'CollectedQuantityMT', label: 'Collected (MT)', align: 'right', render: (r) => formatNumber(r.CollectedQuantityMT, 0) },
            { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
          ]}
        />
      </div>
    </div>
  );
}
