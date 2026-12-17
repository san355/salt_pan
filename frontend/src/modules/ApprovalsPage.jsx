import { useCallback, useEffect, useState } from 'react';
import { Check, Eye, X } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatDate, formatDateTime } from '../utils/formatters';

export default function ApprovalsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [permRequests, setPermRequests] = useState([]);
  const [statusFilter, setStatusFilter] = useState('SUBMITTED');
  const [loading, setLoading] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);
  const [reviewingPermId, setReviewingPermId] = useState(null);
  const [permRemarks, setPermRemarks] = useState({});

  const [detail, setDetail] = useState(null);
  const [rejectModal, setRejectModal] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  const canDecide = user?.role === 'MANAGER';
  const canAuthorizeCorrection = user?.role === 'MANAGER';

  const loadRows = useCallback(() => setRefreshTick((t) => t + 1), []);

  useEffect(() => {
    let active = true;
    const q = statusFilter ? `?status=${statusFilter}&limit=50` : '?limit=50';
    Promise.all([
      axiosClient.get(`/approvals${q}`),
      axiosClient.get('/labour/permission-requests?limit=50').catch(() => ({ data: { data: [] } })),
    ])
      .then(([appRes, permRes]) => {
        if (!active) return;
        setRows(appRes.data.data || []);
        setPermRequests(permRes.data.data || []);
      })
      .catch((err) => {
        if (active) toast.error(getErrorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [statusFilter, refreshTick, toast]);

  const handlePermissionDecision = async (reqRow, action) => {
    if (reviewingPermId) return;
    setReviewingPermId(reqRow.RequestId);
    try {
      await axiosClient.post(`/labour/permission-requests/${reqRow.RequestId}/review`, {
        action,
        managerRemarks: permRemarks[reqRow.RequestId] || '',
      });
      toast.success(`Worker permission request ${action.toLowerCase()}`);
      loadRows();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setReviewingPermId(null);
    }
  };

  const openDetail = async (id) => {
    try {
      const res = await axiosClient.get(`/approvals/${id}`);
      setDetail(res.data.data);
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleApprove = async (id) => {
    try {
      await axiosClient.post(`/approvals/${id}/approve`, { comments: 'Verified and approved' });
      toast.success('Submission approved and locked');
      setDetail(null);
      loadRows();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleReject = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post(`/approvals/${rejectModal.ApprovalId}/reject`, { reason: rejectReason });
      toast.success('Submission rejected and returned to submitter');
      setRejectModal(null);
      setRejectReason('');
      setDetail(null);
      loadRows();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleAuthorizeCorrection = async (id, decision) => {
    try {
      await axiosClient.post(`/approvals/${id}/authorize-correction`, {
        decision,
        comments: decision === 'APPROVE' ? 'Correction authorized' : 'Correction rejected',
      });
      toast.success(`Correction ${decision === 'APPROVE' ? 'authorized and applied' : 'rejected'}`);
      setDetail(null);
      loadRows();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <div>
      <PageHeader
        title="Approvals & Controlled Corrections"
        subtitle="Managers verify production, approve or reject reports, and authorize corrections with an audit trail."
      />

      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Supervisor Worker Permission Requests</span>
          <span className="text-muted text-sm">
            Pending Manager Approval: {permRequests.filter((p) => p.Status === 'PENDING').length}
          </span>
        </div>
        <DataTable
          keyField="RequestId"
          loading={loading}
          rows={permRequests}
          emptyMessage="No supervisor worker permission requests found."
          columns={[
            { key: 'RequestDate', label: 'Date', render: (r) => formatDate(r.RequestDate) },
            { key: 'RequestedByName', label: 'Supervisor' },
            { key: 'AreaLocation', label: 'Area / Pan', render: (r) => `${r.AreaLocation || r.Location || '-'}${r.PanNumber ? ` • ${r.PanNumber}` : ''}` },
            { key: 'RequestedWorkersCount', label: 'Workers Needed', align: 'right', render: (r) => <strong>{r.RequestedWorkersCount}</strong> },
            { key: 'Reason', label: 'Reason' },
            {
              key: 'ProofPhotoUrl',
              label: 'Photo Proof',
              render: (r) => r.ProofPhotoUrl
                ? <a href={r.ProofPhotoUrl} target="_blank" rel="noreferrer" className="btn btn-outline btn-sm">View Photo</a>
                : '-',
            },
            { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
            {
              key: 'ManagerRemarks',
              label: 'Remarks',
              render: (r) => canDecide && r.Status === 'PENDING' ? (
                <input
                  type="text"
                  className="form-control"
                  style={{ minWidth: 140 }}
                  placeholder="Optional remark"
                  value={permRemarks[r.RequestId] || ''}
                  onChange={(e) => setPermRemarks((m) => ({ ...m, [r.RequestId]: e.target.value }))}
                />
              ) : (r.ManagerRemarks || '-'),
            },
            {
              key: 'permActions',
              label: 'Actions',
              render: (r) => canDecide && r.Status === 'PENDING' ? (
                <div className="flex-gap">
                  <button
                    type="button"
                    className="btn btn-success btn-sm"
                    disabled={reviewingPermId === r.RequestId}
                    onClick={() => handlePermissionDecision(r, 'APPROVED')}
                  >
                    <Check size={13} /> Approve
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={reviewingPermId === r.RequestId}
                    onClick={() => handlePermissionDecision(r, 'REJECTED')}
                  >
                    <X size={13} /> Reject
                  </button>
                </div>
              ) : (r.ReviewedByName ? `Reviewed by ${r.ReviewedByName}` : '-'),
            },
          ]}
        />
      </div>

      <div className="filter-bar">
        <div className="form-group">
          <label className="form-label">Workflow Status</label>
          <select className="form-control" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="SUBMITTED">Pending Verification (Submitted)</option>
            <option value="CORRECTION_REQUESTED">Correction Requests</option>
            <option value="APPROVED">Approved (Locked)</option>
            <option value="REJECTED">Rejected</option>
            <option value="">All Workflow Records</option>
          </select>
        </div>
      </div>

      <div className="card">
        <DataTable
          keyField="ApprovalId"
          loading={loading}
          rows={rows}
          emptyMessage="No approval items matching filter."
          columns={[
            { key: 'ApprovalId', label: 'ID' },
            { key: 'ModuleName', label: 'Module' },
            { key: 'RecordId', label: 'Record #' },
            { key: 'PanNumber', label: 'Saltpan', render: (r) => r.PanNumber ? `${r.PanNumber} (${r.PanName})` : 'Common' },
            { key: 'SubmittedByName', label: 'Submitted By' },
            { key: 'SubmittedAt', label: 'Submitted At', render: (r) => formatDateTime(r.SubmittedAt) },
            { key: 'CurrentStatus', label: 'Status', render: (r) => <StatusBadge status={r.CurrentStatus} /> },
            {
              key: 'actions',
              label: 'Actions',
              render: (r) => (
                <div className="flex-gap">
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => openDetail(r.ApprovalId)}>
                    <Eye size={13} /> Inspect
                  </button>
                  {canDecide && r.CurrentStatus === 'SUBMITTED' && (
                    <>
                      <button type="button" className="btn btn-success btn-sm" onClick={() => handleApprove(r.ApprovalId)}>
                        <Check size={13} /> Approve
                      </button>
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => setRejectModal(r)}>
                        <X size={13} /> Reject
                      </button>
                    </>
                  )}
                  {canAuthorizeCorrection && r.CurrentStatus === 'CORRECTION_REQUESTED' && (
                    <>
                      <button type="button" className="btn btn-success btn-sm" onClick={() => handleAuthorizeCorrection(r.ApprovalId, 'APPROVE')}>
                        Authorize Correction
                      </button>
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => handleAuthorizeCorrection(r.ApprovalId, 'REJECT')}>
                        Decline
                      </button>
                    </>
                  )}
                </div>
              ),
            },
          ]}
        />
      </div>

      <Modal
        isOpen={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={`Approval #${detail?.approval?.ApprovalId} — ${detail?.approval?.ModuleName} (#${detail?.approval?.RecordId})`}
      >
        {detail && (
          <div>
            <div className="mb-3">
              <strong>Status:</strong> <StatusBadge status={detail.approval.CurrentStatus} />{' '}
              <span className="text-muted" style={{ marginLeft: 8 }}>Submitted by {detail.approval.SubmittedByName}</span>
            </div>

            {detail.approval.CorrectionReason && (
              <div className="alert-banner warning">
                <strong>Correction Reason:</strong> {detail.approval.CorrectionReason}
                <div className="mono mt-2" style={{ fontSize: 12 }}>
                  Proposed Changes: {detail.approval.ProposedChangesJson}
                </div>
              </div>
            )}

            <h4 className="mb-2">Source Record Data</h4>
            <pre style={{ background: '#f8fafc', padding: 12, borderRadius: 6, border: '1px solid var(--color-border)', overflowX: 'auto', fontSize: 12 }}>
              {JSON.stringify(detail.sourceRecord, null, 2)}
            </pre>

            <h4 className="mt-4 mb-2">Approval History</h4>
            <DataTable
              keyField="HistoryId"
              rows={detail.history}
              columns={[
                { key: 'ActionAt', label: 'Timestamp', render: (h) => formatDateTime(h.ActionAt) },
                { key: 'Action', label: 'Action' },
                { key: 'FromStatus', label: 'From' },
                { key: 'ToStatus', label: 'To' },
                { key: 'ActionByName', label: 'By' },
                { key: 'Comments', label: 'Comments' },
              ]}
            />
          </div>
        )}
      </Modal>

      <Modal isOpen={Boolean(rejectModal)} onClose={() => setRejectModal(null)} title={`Reject Submission #${rejectModal?.RecordId}`} narrow>
        <form onSubmit={handleReject}>
          <div className="form-group mb-4">
            <label className="form-label">Rejection Reason (Mandatory) *</label>
            <textarea rows={3} className="form-control" required minLength={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} />
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setRejectModal(null)}>Cancel</button>
            <button type="submit" className="btn btn-danger">Confirm Reject</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
