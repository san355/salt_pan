import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Edit3, FileEdit, Plus } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import { dailyEntrySchema } from '../validations/schemas';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatDate, formatNumber, todayIso } from '../utils/formatters';
import { formatPanLabel } from '../utils/panDisplay';

export default function DailyEntriesPage() {
  const { user } = useAuth();
  const { toast } = useToast();

  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [saltpans, setSaltpans] = useState([]);
  const [filters, setFilters] = useState({ saltpanId: '', status: '', startDate: '', endDate: '' });
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState(null);
  const [submitMode, setSubmitMode] = useState(true);

  const [corrModal, setCorrModal] = useState(null);
  const [corrReason, setCorrReason] = useState('');
  const [corrSalt, setCorrSalt] = useState('');
  const [corrGyp, setCorrGyp] = useState('');

  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(dailyEntrySchema),
    defaultValues: {
      entryDate: todayIso(),
      shift: 'DAY',
      pansInOperation: 1,
      rawSeawaterReceivedKL: 0,
      waterLevelCm: 0,
      brineDensityBe: 0,
      gypsumFormationObserved: false,
      saltProductionMT: 0,
      gypsumCollectedMT: 0,
      rainfallMm: 0,
    },
  });

  useEffect(() => {
    axiosClient.get('/saltpans?limit=100').then((r) => setSaltpans(r.data.data || [])).catch(() => {});
  }, []);

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ page, limit: 15 });
      Object.entries(filters).forEach(([k, v]) => { if (v) p.set(k, v); });
      const res = await axiosClient.get(`/daily-entries?${p.toString()}`);
      setRows(res.data.data || []);
      setPagination(res.data.pagination);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [page, filters, toast]);

  useEffect(() => { loadRows(); }, [loadRows]);

  const openCreate = () => {
    setEditingEntry(null);
    reset({
      entryDate: todayIso(),
      saltpanId: saltpans[0]?.SaltpanId || '',
      shift: 'DAY',
      pansInOperation: 1,
      rawSeawaterReceivedKL: 0,
      waterLevelCm: 0,
      brineDensityBe: 0,
      gypsumFormationObserved: false,
      saltProductionMT: 0,
      gypsumCollectedMT: 0,
      rainfallMm: 0,
      weatherCondition: 'Sunny',
    });
    setModalOpen(true);
  };

  const openEdit = (row) => {
    setEditingEntry(row);
    reset({
      entryDate: formatDate(row.EntryDate),
      saltpanId: row.SaltpanId,
      shift: row.Shift,
      pansInOperation: row.PansInOperation,
      rawSeawaterReceivedKL: row.RawSeawaterReceivedKL,
      waterLevelCm: row.WaterLevelCm,
      brineDensityBe: row.BrineDensityBe,
      gypsumFormationObserved: Boolean(row.GypsumFormationObserved),
      gypsumFormationRemarks: row.GypsumFormationRemarks || '',
      saltProductionMT: row.SaltProductionMT,
      gypsumCollectedMT: row.GypsumCollectedMT,
      weatherCondition: row.WeatherCondition || '',
      rainfallMm: row.RainfallMm,
      waterLeakageNotes: row.WaterLeakageNotes || '',
      pumpBreakdownNotes: row.PumpBreakdownNotes || '',
      labourIssuesNotes: row.LabourIssuesNotes || '',
      maintenanceRequiredNotes: row.MaintenanceRequiredNotes || '',
      otherObservations: row.OtherObservations || '',
      tomorrowsPlan: row.TomorrowsPlan || '',
    });
    setModalOpen(true);
  };

  const onSubmit = async (values) => {
    try {
      const payload = { ...values, submitImmediately: submitMode };
      if (editingEntry) {
        await axiosClient.put(`/daily-entries/${editingEntry.DailyEntryId}`, payload);
        toast.success(submitMode ? 'Daily entry resubmitted for verification' : 'Draft updated');
      } else {
        await axiosClient.post('/daily-entries', payload);
        toast.success(submitMode ? 'Daily report submitted to Manager' : 'Saved as draft');
      }
      setModalOpen(false);
      loadRows();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleCorrectionRequest = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post('/approvals/correction-request', {
        moduleName: 'DailyEntries',
        recordId: corrModal.DailyEntryId,
        reason: corrReason,
        proposedChanges: {
          SaltProductionMT: Number(corrSalt),
          GypsumCollectedMT: Number(corrGyp),
        },
      });
      toast.success('Correction request submitted for Manager authorization');
      setCorrModal(null);
      setCorrReason('');
      loadRows();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const canCreate = user?.role === 'SUPERVISOR';
  const canEdit = canCreate || user?.role === 'MANAGER';

  return (
    <div>
      <PageHeader
        title={user?.role === 'SUPERVISOR' ? 'Daily Saltpan Production Entry' : 'Daily Production Review'}
        subtitle={user?.role === 'SUPERVISOR'
          ? 'Enter daily production and operational readings for assigned pans.'
          : 'Review submitted entries and use the approval workflow for verification and audited corrections.'}
        actions={canCreate && (
          <button type="button" className="btn btn-teal" onClick={openCreate}>
            <Plus size={15} /> New Daily Entry
          </button>
        )}
      />

      <div className="filter-bar">
        <div className="form-group">
          <label className="form-label">Saltpan</label>
          <select className="form-control" value={filters.saltpanId} onChange={(e) => { setPage(1); setFilters({ ...filters, saltpanId: e.target.value }); }}>
            <option value="">All Assigned</option>
            {saltpans.map((s) => <option key={s.SaltpanId} value={s.SaltpanId}>{formatPanLabel(s)}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">Status</label>
          <select className="form-control" value={filters.status} onChange={(e) => { setPage(1); setFilters({ ...filters, status: e.target.value }); }}>
            <option value="">All Statuses</option>
            <option value="DRAFT">Draft</option>
            <option value="SUBMITTED">Submitted</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="CORRECTION_REQUESTED">Correction Req.</option>
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">From</label>
          <input type="date" className="form-control" value={filters.startDate} onChange={(e) => { setPage(1); setFilters({ ...filters, startDate: e.target.value }); }} />
        </div>
        <div className="form-group">
          <label className="form-label">To</label>
          <input type="date" className="form-control" value={filters.endDate} onChange={(e) => { setPage(1); setFilters({ ...filters, endDate: e.target.value }); }} />
        </div>
      </div>

      <div className="card">
        <DataTable
          keyField="DailyEntryId"
          loading={loading}
          rows={rows}
          pagination={pagination}
          onPageChange={setPage}
          columns={[
            { key: 'EntryDate', label: 'Date', render: (r) => formatDate(r.EntryDate) },
            { key: 'PanNumber', label: 'Saltpan', render: (r) => `${r.PanNumber} (${r.PanName})` },
            { key: 'Shift', label: 'Shift' },
            { key: 'RawSeawaterReceivedKL', label: 'Seawater (KL)', align: 'right', render: (r) => formatNumber(r.RawSeawaterReceivedKL, 1) },
            { key: 'BrineDensityBe', label: 'Density (°Bé)', align: 'right', render: (r) => formatNumber(r.BrineDensityBe, 2) },
            { key: 'SaltProductionMT', label: 'Salt (MT)', align: 'right', render: (r) => formatNumber(r.SaltProductionMT, 2) },
            { key: 'GypsumCollectedMT', label: 'Gypsum (MT)', align: 'right', render: (r) => formatNumber(r.GypsumCollectedMT, 2) },
            { key: 'SupervisorName', label: 'Prepared By' },
            {
              key: 'Status',
              label: 'Status',
              render: (r) => (
                <div>
                  <StatusBadge status={r.Status} />
                  {r.RejectionReason && <div className="text-danger" style={{ fontSize: 11, marginTop: 3 }}>Reason: {r.RejectionReason}</div>}
                </div>
              ),
            },
            {
              key: 'actions',
              label: 'Actions',
              render: (r) => (
                <div className="flex-gap">
                  {['DRAFT', 'REJECTED'].includes(r.Status) && canEdit && (
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => openEdit(r)}>
                      <Edit3 size={13} /> {user?.role === 'MANAGER' ? 'Correct' : 'Edit'}
                    </button>
                  )}
                  {r.Status === 'APPROVED' && canCreate && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => {
                        setCorrModal(r);
                        setCorrSalt(String(r.SaltProductionMT));
                        setCorrGyp(String(r.GypsumCollectedMT));
                      }}
                    >
                      <FileEdit size={13} /> Request Correction
                    </button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </div>

      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingEntry ? `Edit Daily Entry #${editingEntry.DailyEntryId}` : 'New Daily Saltpan Operational Report'}
      >
        <form onSubmit={handleSubmit(onSubmit)}>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Date *</label>
              <input type="date" className="form-control" disabled={Boolean(editingEntry)} {...register('entryDate')} />
              {errors.entryDate && <span className="form-error">{errors.entryDate.message}</span>}
            </div>
            <div className="form-group">
              <label className="form-label">Saltpan *</label>
              <select className="form-control" disabled={Boolean(editingEntry)} {...register('saltpanId')}>
                <option value="">Select Saltpan</option>
                {saltpans.map((s) => <option key={s.SaltpanId} value={s.SaltpanId}>{formatPanLabel(s)}</option>)}
              </select>
              {errors.saltpanId && <span className="form-error">{errors.saltpanId.message}</span>}
            </div>
            <div className="form-group">
              <label className="form-label">Shift *</label>
              <select className="form-control" disabled={Boolean(editingEntry)} {...register('shift')}>
                <option value="DAY">Day</option>
                <option value="MORNING">Morning</option>
                <option value="EVENING">Evening</option>
                <option value="NIGHT">Night</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Pans in Operation</label>
              <input type="number" className="form-control" {...register('pansInOperation')} />
            </div>
            <div className="form-group">
              <label className="form-label">Raw Seawater Received (KL)</label>
              <input type="number" step="0.01" className="form-control" {...register('rawSeawaterReceivedKL')} />
            </div>
            <div className="form-group">
              <label className="form-label">Water Level (cm)</label>
              <input type="number" step="0.1" className="form-control" {...register('waterLevelCm')} />
            </div>
            <div className="form-group">
              <label className="form-label">Brine Density (°Bé)</label>
              <input type="number" step="0.01" className="form-control" {...register('brineDensityBe')} />
            </div>
            <div className="form-group">
              <label className="form-label">Salt Production (MT)</label>
              <input type="number" step="0.001" className="form-control" {...register('saltProductionMT')} />
            </div>
            <div className="form-group">
              <label className="form-label">Gypsum Collected (MT)</label>
              <input type="number" step="0.001" className="form-control" {...register('gypsumCollectedMT')} />
            </div>
            <div className="form-group">
              <label className="form-label">Weather Condition</label>
              <input className="form-control" placeholder="e.g. Sunny & Windy" {...register('weatherCondition')} />
            </div>
            <div className="form-group">
              <label className="form-label">Rainfall (mm)</label>
              <input type="number" step="0.1" className="form-control" {...register('rainfallMm')} />
            </div>
            <div className="form-group" style={{ justifyContent: 'center' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 18 }}>
                <input type="checkbox" {...register('gypsumFormationObserved')} />
                <span>Gypsum Formation Observed</span>
              </label>
            </div>
            <div className="form-group full">
              <label className="form-label">Gypsum Formation Remarks</label>
              <input className="form-control" {...register('gypsumFormationRemarks')} />
            </div>
            <div className="form-group">
              <label className="form-label">Water Leakage Notes</label>
              <input className="form-control" {...register('waterLeakageNotes')} />
            </div>
            <div className="form-group">
              <label className="form-label">Pump Breakdown Notes</label>
              <input className="form-control" {...register('pumpBreakdownNotes')} />
            </div>
            <div className="form-group">
              <label className="form-label">Labour Issues Notes</label>
              <input className="form-control" {...register('labourIssuesNotes')} />
            </div>
            <div className="form-group">
              <label className="form-label">Maintenance Required Notes</label>
              <input className="form-control" {...register('maintenanceRequiredNotes')} />
            </div>
            <div className="form-group full">
              <label className="form-label">Other Observations</label>
              <textarea rows={2} className="form-control" {...register('otherObservations')} />
            </div>
            <div className="form-group full">
              <label className="form-label">Tomorrow&apos;s Plan</label>
              <textarea rows={2} className="form-control" {...register('tomorrowsPlan')} />
            </div>
          </div>

          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-outline" disabled={isSubmitting} onClick={() => setSubmitMode(false)}>
              Save as Draft
            </button>
            <button type="submit" className="btn btn-teal" disabled={isSubmitting} onClick={() => setSubmitMode(true)}>
              Submit for Approval
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(corrModal)}
        onClose={() => setCorrModal(null)}
        title={`Request Correction — Daily Entry #${corrModal?.DailyEntryId}`}
        narrow
      >
        <form onSubmit={handleCorrectionRequest}>
          <p className="text-muted mb-3" style={{ fontSize: 12.5 }}>
            Approved entries are locked. Specify the corrected values and reason for Manager/MD authorization.
          </p>
          <div className="form-group mb-3">
            <label className="form-label">Proposed Salt Production (MT)</label>
            <input type="number" step="0.001" className="form-control" required value={corrSalt} onChange={(e) => setCorrSalt(e.target.value)} />
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Proposed Gypsum Collected (MT)</label>
            <input type="number" step="0.001" className="form-control" required value={corrGyp} onChange={(e) => setCorrGyp(e.target.value)} />
          </div>
          <div className="form-group mb-4">
            <label className="form-label">Correction Reason *</label>
            <textarea rows={3} className="form-control" required minLength={5} value={corrReason} onChange={(e) => setCorrReason(e.target.value)} />
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setCorrModal(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Submit Correction Request</button>
          </div>
        </form>
      </Modal>

      {/* Location-wise Saltpan Plot Fields (PDF Content), Visual Grid & Drag-to-Inspect */}
    </div>
  );
}
