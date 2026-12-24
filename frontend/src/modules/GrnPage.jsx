import { useCallback, useEffect, useState } from 'react';
import { Edit3, PackageCheck, Plus, RefreshCw } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import { formatDate, todayIso } from '../utils/formatters';

function fmtQty(val) {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString('en-IN', { maximumFractionDigits: 3 });
}

export default function GrnPage() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [grns, setGrns] = useState([]);
  const [pos, setPos] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [products, setProducts] = useState([]);
  const [grnNumber, setGrnNumber] = useState('');
  const [editingGrnId, setEditingGrnId] = useState(null);
  const [flowMode, setFlowMode] = useState('PO_TO_GRN');

  const [form, setForm] = useState({
    grnDate: todayIso(),
    poId: '',
    supplierId: '',
    productId: '',
    orderedQuantityMT: '',
    receivedQuantityMT: '',
    acceptedQuantityMT: '',
    rejectedQuantityMT: '0',
    remarks: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [gRes, numRes, poRes, supRes, prodRes, setRes] = await Promise.all([
        axiosClient.get('/trade/grns'),
        axiosClient.get(`/trade/grns/next-number?date=${todayIso()}`),
        axiosClient.get('/trade/pos'),
        axiosClient.get('/suppliers?limit=200').catch(() => ({ data: { data: [] } })),
        axiosClient.get('/products?limit=100').catch(() => ({ data: { data: [] } })),
        axiosClient.get('/settings').catch(() => ({ data: { data: [] } })),
      ]);
      const modeRow = (setRes.data?.data || []).find((s) => s.SettingKey === 'PO_GRN_FLOW_MODE');
      if (modeRow?.SettingValue) setFlowMode(modeRow.SettingValue);
      setGrns(gRes.data?.data || []);
      setGrnNumber(numRes.data?.data?.grnNumber || '');
      setPos(poRes.data?.data || []);
      setSuppliers(supRes.data?.data || []);
      setProducts(prodRes.data?.data || []);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const handlePoSelect = (poId) => {
    const found = pos.find((p) => String(p.PoId) === String(poId));
    if (!found) {
      setForm((prev) => ({ ...prev, poId: '' }));
      return;
    }
    const remaining = Math.max(0, Number(found.OrderedQuantityMT) - Number(found.ReceivedQuantityMT || 0));
    setForm((prev) => ({
      ...prev,
      poId: String(found.PoId),
      supplierId: found.SupplierId ? String(found.SupplierId) : '',
      productId: String(found.ProductId),
      orderedQuantityMT: String(found.OrderedQuantityMT),
      receivedQuantityMT: remaining > 0 ? String(remaining) : '',
      acceptedQuantityMT: remaining > 0 ? String(remaining) : '',
      rejectedQuantityMT: '0',
    }));
  };

  const handleAcceptedChange = (val) => {
    const recv = Number(form.receivedQuantityMT || 0);
    const acc = Number(val || 0);
    const rej = Number.isFinite(recv) && Number.isFinite(acc) ? Math.max(0, Number((recv - acc).toFixed(3))) : 0;
    setForm((prev) => ({ ...prev, acceptedQuantityMT: val, rejectedQuantityMT: String(rej) }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const sup = suppliers.find((s) => String(s.SupplierId) === String(form.supplierId));
      const payload = {
        grnDate: form.grnDate || todayIso(),
        poId: form.poId ? Number(form.poId) : null,
        supplierId: form.supplierId ? Number(form.supplierId) : null,
        supplierName: sup?.SupplierName,
        productId: Number(form.productId),
        orderedQuantityMT: form.orderedQuantityMT ? Number(form.orderedQuantityMT) : Number(form.receivedQuantityMT),
        receivedQuantityMT: Number(form.receivedQuantityMT),
        acceptedQuantityMT: Number(form.acceptedQuantityMT),
        rejectedQuantityMT: Number(form.rejectedQuantityMT || 0),
        remarks: form.remarks.trim() || undefined,
      };
      if (editingGrnId) {
        const res = await axiosClient.put(`/trade/grns/${editingGrnId}`, payload);
        toast.success(res.data?.message || 'GRN updated.');
      } else {
        const res = await axiosClient.post('/trade/grns', payload);
        toast.success(res.data?.message || 'GRN saved and stock updated.');
      }
      setEditingGrnId(null);
      setForm({
        grnDate: todayIso(),
        poId: '',
        supplierId: '',
        productId: '',
        orderedQuantityMT: '',
        receivedQuantityMT: '',
        acceptedQuantityMT: '',
        rejectedQuantityMT: '0',
        remarks: '',
      });
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleEditGrn = (row) => {
    setEditingGrnId(row.GrnId);
    setForm({
      grnDate: row.GrnDate ? String(row.GrnDate).slice(0, 10) : todayIso(),
      poId: row.PoId ? String(row.PoId) : '',
      supplierId: row.SupplierId ? String(row.SupplierId) : '',
      productId: row.ProductId ? String(row.ProductId) : '',
      orderedQuantityMT: row.OrderedQuantityMT != null ? String(Number(row.OrderedQuantityMT)) : '',
      receivedQuantityMT: row.ReceivedQuantityMT != null ? String(Number(row.ReceivedQuantityMT)) : '',
      acceptedQuantityMT: row.AcceptedQuantityMT != null ? String(Number(row.AcceptedQuantityMT)) : '',
      rejectedQuantityMT: row.RejectedQuantityMT != null ? String(Number(row.RejectedQuantityMT)) : '0',
      remarks: row.Remarks || '',
    });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Goods Receipt Notes (GRN)"
        subtitle={`Record goods received against Purchase Orders. Accepted quantity automatically updates stock. Active Mode: ${flowMode === 'GRN_TO_PO' ? 'GRN → PO' : 'PO → GRN'}.`}
        actions={
          <button type="button" className="btn btn-outline btn-sm" onClick={loadData} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
        }
      />

      <div className="card">
        <div className="card-header">
          <span className="card-title"><PackageCheck size={15} /> {editingGrnId ? 'Edit Goods Receipt Note' : 'New Goods Receipt Note'}</span>
          <strong style={{ color: '#0f2942', fontSize: 13 }}>{editingGrnId ? (grns.find((g) => g.GrnId === editingGrnId)?.GrnNumber || grnNumber) : (grnNumber || 'Auto GRN No')}</strong>
        </div>
        <form onSubmit={handleSubmit} className="card-body">
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">GRN Number (Auto)</label>
              <input type="text" readOnly className="form-control" value={grnNumber} style={{ background: '#f8fafc', fontWeight: 700 }} />
            </div>
            <div className="form-group">
              <label className="form-label">PO Reference</label>
              <select className="form-control" value={form.poId} onChange={(e) => handlePoSelect(e.target.value)}>
                <option value="">Direct Receipt (No PO)</option>
                {pos.filter((p) => p.Status !== 'CANCELLED').map((p) => (
                  <option key={p.PoId} value={p.PoId}>
                    {p.PoNumber} — {p.SupplierName} / {p.ProductName} ({p.Status})
                  </option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Received Date *</label>
              <input type="date" required className="form-control" value={form.grnDate} onChange={(e) => setForm({ ...form, grnDate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Supplier *</label>
              <select className="form-control" required disabled={!!form.poId} value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })}>
                <option value="">Select Supplier</option>
                {suppliers.map((s) => (
                  <option key={s.SupplierId} value={s.SupplierId}>{s.SupplierName}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Product *</label>
              <select className="form-control" required disabled={!!form.poId} value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })}>
                <option value="">Select Product</option>
                {products.map((p) => (
                  <option key={p.ProductId} value={p.ProductId}>{p.ProductName}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Ordered Qty (MT)</label>
              <input type="number" step="0.001" min="0" readOnly={!!form.poId} className="form-control" value={form.orderedQuantityMT} onChange={(e) => setForm({ ...form, orderedQuantityMT: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Received Qty (MT) *</label>
              <input type="number" step="0.001" min="0.001" required className="form-control" value={form.receivedQuantityMT} onChange={(e) => setForm({ ...form, receivedQuantityMT: e.target.value, acceptedQuantityMT: e.target.value, rejectedQuantityMT: '0' })} />
            </div>
            <div className="form-group">
              <label className="form-label">Accepted Qty (MT) *</label>
              <input type="number" step="0.001" min="0" required className="form-control" value={form.acceptedQuantityMT} onChange={(e) => handleAcceptedChange(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label">Rejected Qty (MT)</label>
              <input type="number" step="0.001" min="0" readOnly className="form-control" style={{ background: '#f8fafc', fontWeight: 700, color: Number(form.rejectedQuantityMT) > 0 ? '#dc2626' : '#64748b' }} value={form.rejectedQuantityMT} />
            </div>
            <div className="form-group full">
              <label className="form-label">Remarks</label>
              <input type="text" className="form-control" placeholder="Quality inspection notes / rejection reason" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
            </div>
          </div>
          <div className="flex-gap mt-3" style={{ justifyContent: 'flex-end' }}>
            {editingGrnId && (
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  setEditingGrnId(null);
                  setForm({
                    grnDate: todayIso(),
                    poId: '',
                    supplierId: '',
                    productId: '',
                    orderedQuantityMT: '',
                    receivedQuantityMT: '',
                    acceptedQuantityMT: '',
                    rejectedQuantityMT: '0',
                    remarks: '',
                  });
                }}
              >
                Cancel
              </button>
            )}
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Plus size={14} /> {saving ? 'Saving GRN...' : editingGrnId ? 'Update GRN' : 'Save GRN & Update Stock'}
            </button>
          </div>
        </form>
      </div>

      <div className="card">
        <div className="card-header">
          <span className="card-title">GRN History ({grns.length})</span>
        </div>
        <DataTable
          keyField="GrnId"
          loading={loading}
          rows={grns}
          emptyMessage="No GRNs recorded yet."
          columns={[
            { key: 'GrnNumber', label: 'GRN No', render: (r) => <strong>{r.GrnNumber}</strong> },
            { key: 'GrnDate', label: 'Date', render: (r) => formatDate(r.GrnDate) },
            { key: 'PoNumber', label: 'PO Ref', render: (r) => r.PoNumber || 'Direct' },
            { key: 'SupplierName', label: 'Supplier' },
            { key: 'ProductName', label: 'Product' },
            { key: 'OrderedQuantityMT', label: 'Ordered', align: 'right', render: (r) => fmtQty(r.OrderedQuantityMT) },
            { key: 'ReceivedQuantityMT', label: 'Received', align: 'right', render: (r) => fmtQty(r.ReceivedQuantityMT) },
            { key: 'AcceptedQuantityMT', label: 'Accepted', align: 'right', render: (r) => <strong style={{ color: '#0f766e' }}>{fmtQty(r.AcceptedQuantityMT)}</strong> },
            { key: 'RejectedQuantityMT', label: 'Rejected', align: 'right', render: (r) => fmtQty(r.RejectedQuantityMT) },
            { key: 'Remarks', label: 'Remarks', render: (r) => r.Remarks || '—' },
            {
              key: 'actions',
              label: 'Action',
              render: (r) => (
                <button type="button" className="btn btn-outline btn-sm" onClick={() => handleEditGrn(r)}>
                  <Edit3 size={13} /> Edit
                </button>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}
