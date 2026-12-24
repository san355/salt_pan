import { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardList, Plus, RefreshCw } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import { formatCurrency, formatDate, formatNumber, todayIso } from '../utils/formatters';

export default function PurchaseOrdersPage() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [pos, setPos] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [products, setProducts] = useState([]);
  const [poNumber, setPoNumber] = useState('');
  const [flowMode, setFlowMode] = useState('PO_TO_GRN');

  const [form, setForm] = useState({
    poDate: todayIso(),
    supplierId: '',
    productId: '',
    orderedQuantityMT: '',
    ratePerMT: '',
    remarks: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [poRes, numRes, supRes, prodRes, setRes] = await Promise.all([
        axiosClient.get('/trade/pos'),
        axiosClient.get(`/trade/pos/next-number?date=${todayIso()}`),
        axiosClient.get('/suppliers?limit=200').catch(() => ({ data: { data: [] } })),
        axiosClient.get('/products?limit=100').catch(() => ({ data: { data: [] } })),
        axiosClient.get('/settings').catch(() => ({ data: { data: [] } })),
      ]);
      const modeRow = (setRes.data?.data || []).find((s) => s.SettingKey === 'PO_GRN_FLOW_MODE');
      if (modeRow?.SettingValue) setFlowMode(modeRow.SettingValue);
      setPos(poRes.data?.data || []);
      setPoNumber(numRes.data?.data?.poNumber || '');
      const supList = supRes.data?.data || [];
      const prodList = prodRes.data?.data || [];
      setSuppliers(supList);
      setProducts(prodList);
      setForm((prev) => ({
        ...prev,
        supplierId: prev.supplierId || (supList[0] ? String(supList[0].SupplierId) : ''),
        productId: prev.productId || (prodList[0] ? String(prodList[0].ProductId) : ''),
      }));
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const totalAmount = useMemo(() => {
    const q = Number(form.orderedQuantityMT || 0);
    const r = Number(form.ratePerMT || 0);
    return Number.isFinite(q) && Number.isFinite(r) ? q * r : 0;
  }, [form.orderedQuantityMT, form.ratePerMT]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.supplierId) return toast.error('Select a supplier.');
    if (!form.productId) return toast.error('Select a product.');
    setSaving(true);
    try {
      const sup = suppliers.find((s) => String(s.SupplierId) === String(form.supplierId));
      await axiosClient.post('/trade/pos', {
        poDate: form.poDate || todayIso(),
        supplierId: Number(form.supplierId),
        supplierName: sup?.SupplierName,
        productId: Number(form.productId),
        orderedQuantityMT: Number(form.orderedQuantityMT),
        ratePerMT: Number(form.ratePerMT),
        remarks: form.remarks.trim() || undefined,
      });
      toast.success('Purchase Order created.');
      setForm((prev) => ({ ...prev, orderedQuantityMT: '', ratePerMT: '', remarks: '' }));
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Purchase Orders (PO)"
        subtitle={`Create supplier purchase orders and track received quantities against GRNs. Active Mode: ${flowMode === 'GRN_TO_PO' ? 'GRN → PO' : 'PO → GRN'}.`}
        actions={
          <button type="button" className="btn btn-outline btn-sm" onClick={loadData} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
        }
      />

      <div className="card">
        <div className="card-header">
          <span className="card-title"><ClipboardList size={15} /> New Purchase Order</span>
          <strong style={{ color: '#0f2942', fontSize: 13 }}>{poNumber || 'Auto PO No'}</strong>
        </div>
        <form onSubmit={handleSubmit} className="card-body">
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">PO Number (Auto)</label>
              <input type="text" className="form-control" readOnly value={poNumber} style={{ background: '#f8fafc', fontWeight: 700 }} />
            </div>
            <div className="form-group">
              <label className="form-label">PO Date *</label>
              <input type="date" required className="form-control" value={form.poDate} onChange={(e) => setForm({ ...form, poDate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Supplier *</label>
              <select className="form-control" required value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })}>
                {suppliers.length === 0 && <option value="">Add supplier in Master Form</option>}
                {suppliers.map((s) => (
                  <option key={s.SupplierId} value={s.SupplierId}>{s.SupplierName}{s.GoodsSupplied ? ` (${s.GoodsSupplied})` : ''}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Product *</label>
              <select className="form-control" required value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })}>
                {products.map((p) => (
                  <option key={p.ProductId} value={p.ProductId}>{p.ProductName} ({p.Unit || 'MT'})</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Ordered Quantity (MT) *</label>
              <input type="number" step="0.001" min="0.001" required className="form-control" placeholder="0.000" value={form.orderedQuantityMT} onChange={(e) => setForm({ ...form, orderedQuantityMT: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Rate (₹ / MT) *</label>
              <input type="number" step="0.01" min="0" required className="form-control" placeholder="0.00" value={form.ratePerMT} onChange={(e) => setForm({ ...form, ratePerMT: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Total Amount (Auto)</label>
              <input type="text" readOnly className="form-control" style={{ background: '#f8fafc', fontWeight: 700, color: '#0f766e' }} value={formatCurrency(totalAmount)} />
            </div>
            <div className="form-group full">
              <label className="form-label">Remarks</label>
              <input type="text" className="form-control" placeholder="Delivery terms / notes" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
            </div>
          </div>
          <div className="flex-gap mt-3" style={{ justifyContent: 'flex-end' }}>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Plus size={14} /> {saving ? 'Saving PO...' : 'Create Purchase Order'}
            </button>
          </div>
        </form>
      </div>

      <div className="card">
        <div className="card-header">
          <span className="card-title">Purchase Order History ({pos.length})</span>
        </div>
        <DataTable
          keyField="PoId"
          loading={loading}
          rows={pos}
          emptyMessage="No purchase orders created yet."
          columns={[
            { key: 'PoNumber', label: 'PO Number', render: (r) => <strong>{r.PoNumber}</strong> },
            { key: 'PoDate', label: 'Date', render: (r) => formatDate(r.PoDate) },
            { key: 'SupplierName', label: 'Supplier' },
            { key: 'ProductName', label: 'Product' },
            { key: 'OrderedQuantityMT', label: 'Ordered (MT)', align: 'right', render: (r) => formatNumber(r.OrderedQuantityMT, 3) },
            { key: 'ReceivedQuantityMT', label: 'Received (MT)', align: 'right', render: (r) => formatNumber(r.ReceivedQuantityMT, 3) },
            { key: 'RatePerMT', label: 'Rate', align: 'right', render: (r) => formatCurrency(r.RatePerMT) },
            { key: 'TotalAmount', label: 'Total Amount', align: 'right', render: (r) => <strong>{formatCurrency(r.TotalAmount)}</strong> },
            { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
          ]}
        />
      </div>
    </div>
  );
}
