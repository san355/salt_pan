import { useCallback, useEffect, useState } from 'react';
import { Activity, Plus } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import KpiCard from '../components/KpiCard';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatDate, formatNumber, todayIso } from '../utils/formatters';
import { formatPanLabel } from '../utils/panDisplay';

export default function GypsumPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const canWrite = user?.role === 'SUPERVISOR';
  const [tab, setTab] = useState('entries');
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({
    gypsumSummary: { dailyMT: 0, weeklyMT: 0, monthlyMT: 0, yearlyMT: 0 },
    panGypsumReport: [],
  });
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [saltpans, setSaltpans] = useState([]);
  const [crystallizers, setCrystallizers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [form, setForm] = useState({
    entryDate: todayIso(),
    saltpanId: '',
    crystallizerId: '',
    collectionArea: '',
    formationQuantityMT: '0',
    collectedQuantityMT: '',
    qualityGrade: 'Commercial-85%',
    remarks: '',
  });

  useEffect(() => {
    Promise.all([
      axiosClient.get('/saltpans?limit=100'),
      axiosClient.get('/crystallizers?limit=100'),
    ]).then(([pRes, cRes]) => {
      setSaltpans(pRes.data.data || []);
      setCrystallizers(cRes.data.data || []);
    }).catch(() => {});
  }, []);

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const [res, sumRes] = await Promise.all([
        axiosClient.get(`/gypsum-entries?page=${page}&limit=15`),
        axiosClient.get('/gypsum-summary'),
      ]);
      setRows(res.data.data || []);
      setPagination(res.data.pagination);
      if (sumRes.data?.data) setSummary(sumRes.data.data);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [page, toast]);

  useEffect(() => { loadRows(); }, [loadRows]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post('/gypsum-entries', {
        entryDate: form.entryDate,
        saltpanId: form.saltpanId ? Number(form.saltpanId) : null,
        crystallizerId: form.crystallizerId ? Number(form.crystallizerId) : null,
        collectionArea: form.collectionArea || null,
        formationQuantityMT: Number(form.formationQuantityMT || 0),
        collectedQuantityMT: Number(form.collectedQuantityMT),
        qualityGrade: form.qualityGrade,
        remarks: form.remarks,
      });
      toast.success('Gypsum entry recorded');
      setModalOpen(false);
      loadRows();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <div>
      <PageHeader
        title={canWrite ? 'Gypsum Production — Entry' : 'Gypsum Production — Review'}
        subtitle={canWrite
          ? 'Record formation and collection for assigned pans.'
          : 'Read-only gypsum formation and collection records.'}
        actions={canWrite && (
          <button type="button" className="btn btn-teal" onClick={() => setModalOpen(true)}>
            <Plus size={15} /> Record Gypsum Entry
          </button>
        )}
      />

      <div className="mb-4">
        <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8, color: 'var(--color-text)' }}>
          Total Gypsum Report (Auto-Calculated from Daily Entries)
        </div>
        <div className="kpi-grid">
          <KpiCard label="Daily Gypsum (Today)" value={`${formatNumber(summary.gypsumSummary?.dailyMT, 2)} MT`} icon={Activity} variant="teal" />
          <KpiCard label="Weekly Gypsum (7 Days)" value={`${formatNumber(summary.gypsumSummary?.weeklyMT, 2)} MT`} icon={Activity} variant="navy" />
          <KpiCard label="Monthly Gypsum" value={`${formatNumber(summary.gypsumSummary?.monthlyMT, 2)} MT`} icon={Activity} variant="teal" />
          <KpiCard label="Yearly Gypsum" value={`${formatNumber(summary.gypsumSummary?.yearlyMT, 2)} MT`} icon={Activity} variant="navy" />
        </div>
      </div>

      <div className="tab-bar">
        <button type="button" className={`tab-btn ${tab === 'entries' ? 'active' : ''}`} onClick={() => setTab('entries')}>Gypsum Entries</button>
        <button type="button" className={`tab-btn ${tab === 'report' ? 'active' : ''}`} onClick={() => setTab('report')}>Gypsum Report (D / W / M / Y)</button>
      </div>

      {tab === 'entries' ? (
        <div className="card">
          <DataTable
            keyField="GypsumEntryId"
            loading={loading}
            rows={rows}
            pagination={pagination}
            onPageChange={setPage}
            columns={[
              { key: 'EntryDate', label: 'Date', render: (r) => formatDate(r.EntryDate) },
              { key: 'PanNumber', label: 'Saltpan', render: (r) => r.PanNumber ? `${r.PanNumber} (${r.PanName})` : 'Common Area' },
              { key: 'CollectionArea', label: 'Collection Area / Crystallizer', render: (r) => r.CollectionArea || r.CrystallizerName || '-' },
              { key: 'FormationQuantityMT', label: 'Formation (MT)', align: 'right', render: (r) => formatNumber(r.FormationQuantityMT, 3) },
              { key: 'CollectedQuantityMT', label: 'Collected (MT)', align: 'right', render: (r) => <strong>{formatNumber(r.CollectedQuantityMT, 3)}</strong> },
              { key: 'QualityGrade', label: 'Grade' },
              { key: 'RecordedByName', label: 'Recorded By' },
              { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
            ]}
          />
        </div>
      ) : (
        <div className="card">
          <div className="card-header">
            <span className="card-title"><Activity size={16} /> Pan-wise Gypsum Production — Daily, Weekly, Monthly &amp; Yearly</span>
          </div>
          <DataTable
            keyField="SaltpanId"
            loading={loading}
            rows={summary.panGypsumReport || []}
            emptyMessage="No gypsum entries recorded yet."
            columns={[
              { key: 'Location', label: 'Area' },
              { key: 'PanNumber', label: 'Pan Code' },
              { key: 'PanName', label: 'Saltpan Name' },
              { key: 'DailyMT', label: 'Daily (MT)', align: 'right', render: (r) => formatNumber(r.DailyMT, 2) },
              { key: 'WeeklyMT', label: 'Weekly (MT)', align: 'right', render: (r) => formatNumber(r.WeeklyMT, 2) },
              { key: 'MonthlyMT', label: 'Monthly (MT)', align: 'right', render: (r) => formatNumber(r.MonthlyMT, 2) },
              { key: 'YearlyMT', label: 'Yearly (MT)', align: 'right', render: (r) => <strong>{formatNumber(r.YearlyMT, 2)}</strong> },
            ]}
          />
        </div>
      )}

      {canWrite && <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title="Record Gypsum Formation & Collection">
        <form onSubmit={handleSubmit}>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Date *</label>
              <input type="date" className="form-control" required value={form.entryDate} onChange={(e) => setForm({ ...form, entryDate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Saltpan (Optional for Common Yard)</label>
              <select className="form-control" value={form.saltpanId} onChange={(e) => setForm({ ...form, saltpanId: e.target.value })}>
                <option value="">Common Collection Area</option>
                {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Crystallizer (Optional)</label>
              <select className="form-control" value={form.crystallizerId} onChange={(e) => setForm({ ...form, crystallizerId: e.target.value })}>
                <option value="">None</option>
                {crystallizers.map((c) => <option key={c.CrystallizerId} value={c.CrystallizerId}>{c.CrystallizerCode} — {c.Name}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Collection Area Label</label>
              <input className="form-control" placeholder="e.g. Common Gypsum Yard" value={form.collectionArea} onChange={(e) => setForm({ ...form, collectionArea: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Formation Qty (MT)</label>
              <input type="number" step="0.001" min="0" className="form-control" value={form.formationQuantityMT} onChange={(e) => setForm({ ...form, formationQuantityMT: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Collected Qty (MT) *</label>
              <input type="number" step="0.001" min="0" className="form-control" required value={form.collectedQuantityMT} onChange={(e) => setForm({ ...form, collectedQuantityMT: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Quality / Grade</label>
              <input className="form-control" value={form.qualityGrade} onChange={(e) => setForm({ ...form, qualityGrade: e.target.value })} />
            </div>
            <div className="form-group full">
              <label className="form-label">Remarks</label>
              <input className="form-control" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
            </div>
          </div>
          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-teal">Save Gypsum Entry</button>
          </div>
        </form>
      </Modal>}
    </div>
  );
}
