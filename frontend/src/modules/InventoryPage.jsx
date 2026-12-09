import { useCallback, useEffect, useState } from 'react';
import { Sliders } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatDateTime, formatNumber } from '../utils/formatters';

export default function InventoryPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const canAdjustStock = user?.role === 'MANAGER';
  const [tab, setTab] = useState('central');
  const [centralStock, setCentralStock] = useState([]);
  const [panStock, setPanStock] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);

  const [adjModal, setAdjModal] = useState(false);
  const [adjForm, setAdjForm] = useState({
    productId: '',
    adjustmentType: 'PURCHASE_RECEIPT',
    quantityMT: '',
    reason: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, pRes, tRes, prRes] = await Promise.all([
        axiosClient.get('/stock?scope=central'),
        axiosClient.get('/stock?scope=pan'),
        axiosClient.get('/stock-transactions?limit=50'),
        axiosClient.get('/products?limit=50'),
      ]);
      setCentralStock(cRes.data.data || []);
      setPanStock(pRes.data.data || []);
      setTransactions(tRes.data.data || []);
      const prods = prRes.data.data || [];
      setProducts(prods);
      if (prods[0]) setAdjForm((f) => ({ ...f, productId: f.productId || prods[0].ProductId }));
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const handleAdjust = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post('/stock/adjust', {
        productId: Number(adjForm.productId),
        adjustmentType: adjForm.adjustmentType,
        quantityMT: Number(adjForm.quantityMT),
        reason: adjForm.reason,
      });
      toast.success('Stock balance adjusted & transaction logged');
      setAdjModal(false);
      setAdjForm({ ...adjForm, quantityMT: '', reason: '' });
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <div>
      <PageHeader
        title={canAdjustStock ? 'Inventory & Stock Management' : 'Stock Performance — Read Only'}
        subtitle={canAdjustStock
          ? 'Review salt, gypsum, and bittern stock and record authorized adjustments.'
          : 'View salt, gypsum, and bittern stock balances and movement history.'}
        actions={canAdjustStock && (
          <button type="button" className="btn btn-teal" onClick={() => setAdjModal(true)}>
            <Sliders size={15} /> Receipt / Stock Adjustment
          </button>
        )}
      />

      <div className="tab-bar">
        <button type="button" className={`tab-btn ${tab === 'central' ? 'active' : ''}`} onClick={() => setTab('central')}>Central Product Stock</button>
        <button type="button" className={`tab-btn ${tab === 'pan' ? 'active' : ''}`} onClick={() => setTab('pan')}>Pan-wise Stock</button>
        <button type="button" className={`tab-btn ${tab === 'ledger' ? 'active' : ''}`} onClick={() => setTab('ledger')}>Movement Ledger</button>
      </div>

      {tab === 'central' && (
        <div className="card">
          <DataTable
            keyField="StockId"
            loading={loading}
            rows={centralStock}
            columns={[
              { key: 'ProductCode', label: 'Code' },
              { key: 'ProductName', label: 'Product' },
              { key: 'Unit', label: 'Unit' },
              { key: 'OpeningStockMT', label: 'Opening', align: 'right', render: (r) => formatNumber(r.OpeningStockMT, 3) },
              { key: 'ProductionReceiptsMT', label: 'Production', align: 'right', render: (r) => formatNumber(r.ProductionReceiptsMT, 3) },
              { key: 'PurchaseReceiptsMT', label: 'Receipts', align: 'right', render: (r) => formatNumber(r.PurchaseReceiptsMT, 3) },
              { key: 'DispatchOutMT', label: 'Dispatched', align: 'right', render: (r) => formatNumber(r.DispatchOutMT, 3) },
              { key: 'ApprovedAdjustmentsMT', label: 'Adjustments', align: 'right', render: (r) => formatNumber(r.ApprovedAdjustmentsMT, 3) },
              { key: 'ClosingStockMT', label: 'Closing Stock', align: 'right', render: (r) => <strong>{formatNumber(r.ClosingStockMT, 3)} {r.Unit}</strong> },
              { key: 'IsLowStock', label: 'Status', render: (r) => r.IsLowStock ? <StatusBadge status="BREAKDOWN" /> : <StatusBadge status="ACTIVE" /> },
            ]}
          />
        </div>
      )}

      {tab === 'pan' && (
        <div className="card">
          <DataTable
            keyField="StockId"
            loading={loading}
            rows={panStock}
            emptyMessage="No pan-wise stock movements recorded yet."
            columns={[
              { key: 'PanNumber', label: 'Saltpan', render: (r) => `${r.PanNumber} — ${r.PanName}` },
              { key: 'ProductName', label: 'Product' },
              { key: 'ProductionReceiptsMT', label: 'Production Credited', align: 'right', render: (r) => formatNumber(r.ProductionReceiptsMT, 3) },
              { key: 'ClosingStockMT', label: 'Pan Balance', align: 'right', render: (r) => <strong>{formatNumber(r.ClosingStockMT, 3)} {r.Unit}</strong> },
            ]}
          />
        </div>
      )}

      {tab === 'ledger' && (
        <div className="card">
          <DataTable
            keyField="TransactionId"
            loading={loading}
            rows={transactions}
            columns={[
              { key: 'TransactionDate', label: 'Timestamp', render: (r) => formatDateTime(r.TransactionDate) },
              { key: 'ProductName', label: 'Product' },
              { key: 'TransactionType', label: 'Type' },
              { key: 'QuantityMT', label: 'Qty', align: 'right', render: (r) => formatNumber(r.QuantityMT, 3) },
              { key: 'BalanceBeforeMT', label: 'Before', align: 'right', render: (r) => formatNumber(r.BalanceBeforeMT, 3) },
              { key: 'BalanceAfterMT', label: 'After', align: 'right', render: (r) => <strong>{formatNumber(r.BalanceAfterMT, 3)}</strong> },
              { key: 'Reason', label: 'Reference / Reason' },
              { key: 'CreatedByName', label: 'By' },
            ]}
          />
        </div>
      )}

      {canAdjustStock && <Modal isOpen={adjModal} onClose={() => setAdjModal(false)} title="Record Receipt / Authorized Stock Adjustment" narrow>
        <form onSubmit={handleAdjust}>
          <div className="form-group mb-3">
            <label className="form-label">Product *</label>
            <select className="form-control" required value={adjForm.productId} onChange={(e) => setAdjForm({ ...adjForm, productId: e.target.value })}>
              {products.map((p) => <option key={p.ProductId} value={p.ProductId}>{p.ProductName} ({p.Unit})</option>)}
            </select>
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Movement Type *</label>
            <select className="form-control" value={adjForm.adjustmentType} onChange={(e) => setAdjForm({ ...adjForm, adjustmentType: e.target.value })}>
              <option value="PURCHASE_RECEIPT">Purchase / Inward Receipt (+)</option>
              <option value="ADJUSTMENT_IN">Authorized Adjustment Increase (+)</option>
              <option value="ADJUSTMENT_OUT">Authorized Adjustment Deduction (-)</option>
            </select>
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Quantity (MT / KL) *</label>
            <input type="number" step="0.001" min="0.001" className="form-control" required value={adjForm.quantityMT} onChange={(e) => setAdjForm({ ...adjForm, quantityMT: e.target.value })} />
          </div>
          <div className="form-group mb-4">
            <label className="form-label">Reason / Reference *</label>
            <textarea rows={2} className="form-control" required minLength={3} value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} />
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setAdjModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Apply Stock Movement</button>
          </div>
        </form>
      </Modal>}
    </div>
  );
}
