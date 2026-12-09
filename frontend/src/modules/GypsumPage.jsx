import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatDate, formatNumber, todayIso } from '../utils/formatters';
import { formatPanLabel } from '../utils/panDisplay';

export default function GypsumPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const canWrite = user?.role === 'SUPERVISOR';
  const [rows, setRows] = useState([]);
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
      const res = await axiosClient.get(`/gypsum-entries?page=${page}&limit=15`);
      setRows(res.data.data || []);
      setPagination(res.data.pagination);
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
