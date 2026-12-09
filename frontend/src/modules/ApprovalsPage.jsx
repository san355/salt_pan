import { useCallback, useEffect, useState } from 'react';
import { Check, Eye, X } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatDateTime } from '../utils/formatters';

export default function ApprovalsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [statusFilter, setStatusFilter] = useState('SUBMITTED');
  const [loading, setLoading] = useState(true);

  const [detail, setDetail] = useState(null);
  const [rejectModal, setRejectModal] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  const canDecide = user?.role === 'MANAGER';
  const canAuthorizeCorrection = user?.role === 'MANAGER';

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const q = statusFilter ? `?status=${statusFilter}&limit=50` : '?limit=50';
      const res = await axiosClient.get(`/approvals${q}`);
      setRows(res.data.data || []);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, toast]);

  useEffect(() => { loadRows(); }, [loadRows]);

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
