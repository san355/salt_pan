import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatCurrency, formatDate, formatNumber, todayIso } from '../utils/formatters';

export default function DispatchPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const canManageDispatch = user?.role === 'MANAGER';
  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [products, setProducts] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [form, setForm] = useState({
    dispatchDate: todayIso(),
    productId: '',
    customerId: '',
    vehicleId: '',
    vehicleNumber: '',
    driverName: '',
    driverPhone: '',
    weighmentSlipNo: '',
    grossWeightMT: '',
    tareWeightMT: '',
    quantityMT: '',
    ratePerMT: '',
    deliveryStatus: 'DISPATCHED',
    remarks: '',
  });

  useEffect(() => {
    Promise.all([
      axiosClient.get('/products?limit=50'),
      axiosClient.get('/customers?limit=100'),
      axiosClient.get('/vehicles?limit=100'),
    ]).then(([prRes, cRes, vRes]) => {
      const prods = prRes.data.data || [];
      setProducts(prods);
      setCustomers(cRes.data.data || []);
      setVehicles(vRes.data.data || []);
      if (prods[0]) setForm((f) => ({ ...f, productId: prods[0].ProductId }));
    }).catch(() => {});
  }, []);

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axiosClient.get(`/dispatch?page=${page}&limit=15`);
      setRows(res.data.data || []);
      setPagination(res.data.pagination);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [page, toast]);

  useEffect(() => { loadRows(); }, [loadRows]);

  const onVehicleSelect = (vId) => {
    const v = vehicles.find((x) => String(x.VehicleId) === String(vId));
    setForm((f) => ({
      ...f,
      vehicleId: vId,
      vehicleNumber: v ? v.VehicleNumber : f.vehicleNumber,
      driverName: v?.DriverName || f.driverName,
      driverPhone: v?.DriverPhone || f.driverPhone,
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post('/dispatch', {
        dispatchDate: form.dispatchDate,
        productId: Number(form.productId),
        customerId: Number(form.customerId),
        vehicleId: form.vehicleId ? Number(form.vehicleId) : null,
        vehicleNumber: form.vehicleNumber,
        driverName: form.driverName || null,
        driverPhone: form.driverPhone || null,
        weighmentSlipNo: form.weighmentSlipNo || null,
        grossWeightMT: form.grossWeightMT ? Number(form.grossWeightMT) : null,
        tareWeightMT: form.tareWeightMT ? Number(form.tareWeightMT) : null,
        quantityMT: Number(form.quantityMT),
        ratePerMT: Number(form.ratePerMT),
        deliveryStatus: form.deliveryStatus,
        remarks: form.remarks,
      });
      toast.success('Dispatch created & stock deducted atomically');
      setModalOpen(false);
      loadRows();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const updateStatus = async (row, nextStatus) => {
    try {
      await axiosClient.patch(`/dispatch/${row.DispatchId}/status`, { deliveryStatus: nextStatus });
      toast.success(`Dispatch ${row.DispatchNumber} marked ${nextStatus}`);
      loadRows();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const estTotal = (Number(form.quantityMT || 0) * Number(form.ratePerMT || 0)).toFixed(2);

  return (
    <div>
      <PageHeader
        title={canManageDispatch ? 'Dispatch & Customer Logistics' : 'Dispatch Performance — Read Only'}
        subtitle={canManageDispatch
          ? 'Create dispatches, track deliveries, and reconcile stock.'
          : 'View dispatches, deliveries, and customer logistics.'}
        actions={canManageDispatch && (
          <button type="button" className="btn btn-teal" onClick={() => setModalOpen(true)}>
            <Plus size={15} /> New Dispatch
          </button>
        )}
      />

      <div className="card">
        <DataTable
          keyField="DispatchId"
          loading={loading}
          rows={rows}
          pagination={pagination}
          onPageChange={setPage}
          columns={[
            { key: 'DispatchNumber', label: 'Dispatch #' },
            { key: 'DispatchDate', label: 'Date', render: (r) => formatDate(r.DispatchDate) },
            { key: 'ProductName', label: 'Product' },
            { key: 'CustomerName', label: 'Customer', render: (r) => `${r.CustomerName} (${r.CustomerLocation})` },
            { key: 'VehicleNumber', label: 'Vehicle / Driver', render: (r) => `${r.VehicleNumber}${r.DriverName ? ` (${r.DriverName})` : ''}` },
            { key: 'QuantityMT', label: 'Qty (MT)', align: 'right', render: (r) => <strong>{formatNumber(r.QuantityMT, 3)}</strong> },
            { key: 'RatePerMT', label: 'Rate', align: 'right', render: (r) => formatCurrency(r.RatePerMT) },
            { key: 'TotalAmount', label: 'Total Amount', align: 'right', render: (r) => <strong>{formatCurrency(r.TotalAmount)}</strong> },
            { key: 'DeliveryStatus', label: 'Status', render: (r) => <StatusBadge status={r.DeliveryStatus} /> },
            {
              key: 'actions',
              label: 'Update',
              render: (r) => canManageDispatch && r.DeliveryStatus !== 'DELIVERED' && r.DeliveryStatus !== 'CANCELLED' && (
                <button type="button" className="btn btn-outline btn-sm" onClick={() => updateStatus(r, 'DELIVERED')}>
                  Mark Delivered
                </button>
              ),
            },
          ]}
        />
      </div>

      {canManageDispatch && <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title="Create Product Dispatch">
        <form onSubmit={handleSubmit}>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Dispatch Date *</label>
              <input type="date" className="form-control" required value={form.dispatchDate} onChange={(e) => setForm({ ...form, dispatchDate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Product *</label>
              <select className="form-control" required value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })}>
                {products.map((p) => <option key={p.ProductId} value={p.ProductId}>{p.ProductName} ({p.Unit})</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Customer *</label>
              <select className="form-control" required value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })}>
                <option value="">Select Customer</option>
                {customers.map((c) => <option key={c.CustomerId} value={c.CustomerId}>{c.CustomerName} — {c.Location}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Select Fleet Vehicle (Optional)</label>
              <select className="form-control" value={form.vehicleId} onChange={(e) => onVehicleSelect(e.target.value)}>
                <option value="">Manual Vehicle Entry</option>
                {vehicles.map((v) => <option key={v.VehicleId} value={v.VehicleId}>{v.VehicleNumber} ({v.DriverName})</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Vehicle Number *</label>
              <input className="form-control" required value={form.vehicleNumber} onChange={(e) => setForm({ ...form, vehicleNumber: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Driver Name</label>
              <input className="form-control" value={form.driverName} onChange={(e) => setForm({ ...form, driverName: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Weighment Slip #</label>
              <input className="form-control" value={form.weighmentSlipNo} onChange={(e) => setForm({ ...form, weighmentSlipNo: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Quantity (MT) *</label>
              <input type="number" step="0.001" min="0.001" className="form-control" required value={form.quantityMT} onChange={(e) => setForm({ ...form, quantityMT: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Rate per MT (INR) *</label>
              <input type="number" step="0.01" min="0" className="form-control" required value={form.ratePerMT} onChange={(e) => setForm({ ...form, ratePerMT: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Calculated Total (INR)</label>
              <input className="form-control" readOnly value={formatCurrency(estTotal)} />
            </div>
            <div className="form-group">
              <label className="form-label">Delivery Status</label>
              <select className="form-control" value={form.deliveryStatus} onChange={(e) => setForm({ ...form, deliveryStatus: e.target.value })}>
                <option value="DISPATCHED">Dispatched</option>
                <option value="IN_TRANSIT">In Transit</option>
                <option value="DELIVERED">Delivered</option>
                <option value="PENDING">Pending</option>
              </select>
            </div>
            <div className="form-group full">
              <label className="form-label">Remarks</label>
              <input className="form-control" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
            </div>
          </div>
          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-teal">Confirm Dispatch</button>
          </div>
        </form>
      </Modal>}
    </div>
  );
}
