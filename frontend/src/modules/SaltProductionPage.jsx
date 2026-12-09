import { useCallback, useEffect, useState } from 'react';
import { Plus, Target } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatDate, formatNumber, todayIso } from '../utils/formatters';
import { formatPanLabel } from '../utils/panDisplay';

export default function SaltProductionPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const canViewTargets = ['MANAGER', 'MD'].includes(user?.role);
  const [tab, setTab] = useState('production');
  const [rows, setRows] = useState([]);
  const [targets, setTargets] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [saltpans, setSaltpans] = useState([]);
  const [crystallizers, setCrystallizers] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);

  const [prodModal, setProdModal] = useState(false);
  const [targetModal, setTargetModal] = useState(false);

  const [form, setForm] = useState({
    productionDate: todayIso(),
    saltpanId: '',
    crystallizerId: '',
    productId: '',
    productionQuantityMT: '',
    harvestedQuantityMT: '',
    qualityGrade: 'Grade-A Industrial',
    targetQuantityMT: '',
    remarks: '',
  });
  const [tForm, setTForm] = useState({
    targetYear: new Date().getFullYear(),
    targetMonth: new Date().getMonth() + 1,
    saltpanId: '',
    productId: '',
    targetQuantityMT: '',
    remarks: '',
  });

  useEffect(() => {
    Promise.all([
      axiosClient.get('/saltpans?limit=100'),
      axiosClient.get('/crystallizers?limit=100'),
      axiosClient.get('/products?limit=50'),
    ]).then(([pRes, cRes, prRes]) => {
      setSaltpans(pRes.data.data || []);
      setCrystallizers(cRes.data.data || []);
      const prods = prRes.data.data || [];
      setProducts(prods);
      const saltProd = prods.find((x) => x.Category === 'SALT') || prods[0];
      if (saltProd) {
        setForm((f) => ({ ...f, productId: saltProd.ProductId }));
        setTForm((f) => ({ ...f, productId: saltProd.ProductId }));
      }
    }).catch(() => {});
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const sRes = await axiosClient.get(`/salt-production?page=${page}&limit=15`);
      setRows(sRes.data.data || []);
      setPagination(sRes.data.pagination);
      if (canViewTargets) {
        const tRes = await axiosClient.get(`/production-targets?year=${new Date().getFullYear()}`);
        setTargets(tRes.data.data || []);
      } else {
        setTargets([]);
      }
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [page, canViewTargets, toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const handleProdSubmit = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post('/salt-production', {
        productionDate: form.productionDate,
        saltpanId: Number(form.saltpanId),
        crystallizerId: form.crystallizerId ? Number(form.crystallizerId) : null,
        productId: Number(form.productId),
        productionQuantityMT: Number(form.productionQuantityMT),
        harvestedQuantityMT: Number(form.harvestedQuantityMT || 0),
        qualityGrade: form.qualityGrade,
        targetQuantityMT: form.targetQuantityMT ? Number(form.targetQuantityMT) : null,
        remarks: form.remarks,
      });
      toast.success('Salt production recorded');
      setProdModal(false);
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleTargetSubmit = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post('/production-targets', {
        targetYear: Number(tForm.targetYear),
        targetMonth: Number(tForm.targetMonth),
        saltpanId: tForm.saltpanId ? Number(tForm.saltpanId) : null,
        productId: Number(tForm.productId),
        targetQuantityMT: Number(tForm.targetQuantityMT),
        remarks: tForm.remarks,
      });
      toast.success('Monthly production target saved');
      setTargetModal(false);
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <div>
      <PageHeader
        title={user?.role === 'SUPERVISOR'
          ? 'Salt Production — Entry'
          : user?.role === 'MANAGER' ? 'Production Verification & Targets' : 'Production Targets & Performance'}
        subtitle={user?.role === 'SUPERVISOR'
          ? 'Record measured production and harvesting for assigned pans.'
          : user?.role === 'MANAGER'
            ? 'Verify submitted production and maintain monthly targets.'
            : 'Read-only production performance and monthly targets.'}
        actions={
          <>
            {user?.role === 'MANAGER' && (
              <button type="button" className="btn btn-outline" onClick={() => setTargetModal(true)}>
                <Target size={15} /> Set Monthly Target
              </button>
            )}
            {user?.role === 'SUPERVISOR' && (
              <button type="button" className="btn btn-teal" onClick={() => setProdModal(true)}>
                <Plus size={15} /> Record Salt Production
              </button>
            )}
          </>
        }
      />

      <div className="tab-bar">
        <button type="button" className={`tab-btn ${tab === 'production' ? 'active' : ''}`} onClick={() => setTab('production')}>Production & Harvesting</button>
        {canViewTargets && <button type="button" className={`tab-btn ${tab === 'targets' ? 'active' : ''}`} onClick={() => setTab('targets')}>Monthly Targets</button>}
      </div>

      {tab === 'production' ? (
        <div className="card">
          <DataTable
            keyField="SaltProductionId"
            loading={loading}
            rows={rows}
            pagination={pagination}
            onPageChange={setPage}
            columns={[
              { key: 'ProductionDate', label: 'Date', render: (r) => formatDate(r.ProductionDate) },
              { key: 'PanNumber', label: 'Saltpan', render: (r) => `${r.PanNumber} — ${r.PanName}` },
              { key: 'CrystallizerName', label: 'Crystallizer', render: (r) => r.CrystallizerName || '-' },
              { key: 'ProductName', label: 'Product' },
              { key: 'ProductionQuantityMT', label: 'Produced (MT)', align: 'right', render: (r) => <strong>{formatNumber(r.ProductionQuantityMT, 3)}</strong> },
              { key: 'HarvestedQuantityMT', label: 'Harvested (MT)', align: 'right', render: (r) => formatNumber(r.HarvestedQuantityMT, 3) },
              { key: 'QualityGrade', label: 'Grade' },
              { key: 'RecordedByName', label: 'Recorded By' },
              { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
            ]}
          />
        </div>
      ) : (
        <div className="card">
          <DataTable
            keyField="TargetId"
            loading={loading}
            rows={targets}
            columns={[
              { key: 'period', label: 'Period', render: (r) => `${r.TargetYear}-${String(r.TargetMonth).padStart(2, '0')}` },
              { key: 'PanNumber', label: 'Saltpan', render: (r) => r.PanNumber ? `${r.PanNumber} (${r.PanName})` : 'Overall Plant' },
              { key: 'ProductName', label: 'Product' },
              { key: 'TargetQuantityMT', label: 'Target (MT)', align: 'right', render: (r) => <strong>{formatNumber(r.TargetQuantityMT, 2)}</strong> },
              { key: 'SetByName', label: 'Set By' },
              { key: 'Remarks', label: 'Remarks' },
            ]}
          />
        </div>
      )}

      {user?.role === 'SUPERVISOR' && <Modal isOpen={prodModal} onClose={() => setProdModal(false)} title="Record Salt Production & Harvest">
        <form onSubmit={handleProdSubmit}>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Production Date *</label>
              <input type="date" className="form-control" required value={form.productionDate} onChange={(e) => setForm({ ...form, productionDate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Saltpan *</label>
              <select className="form-control" required value={form.saltpanId} onChange={(e) => setForm({ ...form, saltpanId: e.target.value })}>
                <option value="">Select Saltpan</option>
                {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Crystallizer</label>
              <select className="form-control" value={form.crystallizerId} onChange={(e) => setForm({ ...form, crystallizerId: e.target.value })}>
                <option value="">Optional</option>
                {crystallizers.map((c) => <option key={c.CrystallizerId} value={c.CrystallizerId}>{c.CrystallizerCode} — {c.Name}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Product *</label>
              <select className="form-control" required value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })}>
                {products.filter((p) => p.Category !== 'GYPSUM').map((p) => <option key={p.ProductId} value={p.ProductId}>{p.ProductName} ({p.Unit})</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Production Qty (MT) *</label>
              <input type="number" step="0.001" min="0" className="form-control" required value={form.productionQuantityMT} onChange={(e) => setForm({ ...form, productionQuantityMT: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Harvested Qty (MT)</label>
              <input type="number" step="0.001" min="0" className="form-control" value={form.harvestedQuantityMT} onChange={(e) => setForm({ ...form, harvestedQuantityMT: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Quality / Grade</label>
              <input className="form-control" value={form.qualityGrade} onChange={(e) => setForm({ ...form, qualityGrade: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Daily Target (MT)</label>
              <input type="number" step="0.001" min="0" className="form-control" value={form.targetQuantityMT} onChange={(e) => setForm({ ...form, targetQuantityMT: e.target.value })} />
            </div>
            <div className="form-group full">
              <label className="form-label">Remarks</label>
              <input className="form-control" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
            </div>
          </div>
          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setProdModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-teal">Save Production</button>
          </div>
        </form>
      </Modal>}

      {user?.role === 'MANAGER' && <Modal isOpen={targetModal} onClose={() => setTargetModal(false)} title="Set Monthly Production Target" narrow>
        <form onSubmit={handleTargetSubmit}>
          <div className="form-group mb-3">
            <label className="form-label">Year / Month</label>
            <div className="flex-gap">
              <input type="number" className="form-control" value={tForm.targetYear} onChange={(e) => setTForm({ ...tForm, targetYear: e.target.value })} />
              <input type="number" min="1" max="12" className="form-control" value={tForm.targetMonth} onChange={(e) => setTForm({ ...tForm, targetMonth: e.target.value })} />
            </div>
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Saltpan</label>
            <select className="form-control" value={tForm.saltpanId} onChange={(e) => setTForm({ ...tForm, saltpanId: e.target.value })}>
              <option value="">Overall Plant</option>
              {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
            </select>
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Product</label>
            <select className="form-control" value={tForm.productId} onChange={(e) => setTForm({ ...tForm, productId: e.target.value })}>
              {products.map((p) => <option key={p.ProductId} value={p.ProductId}>{p.ProductName}</option>)}
            </select>
          </div>
          <div className="form-group mb-4">
            <label className="form-label">Target Quantity (MT) *</label>
            <input type="number" step="0.01" min="0.01" className="form-control" required value={tForm.targetQuantityMT} onChange={(e) => setTForm({ ...tForm, targetQuantityMT: e.target.value })} />
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setTargetModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Target</button>
          </div>
        </form>
      </Modal>}
    </div>
  );
}
