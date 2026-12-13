import { useCallback, useEffect, useState } from 'react';
import { IndianRupee, Plus } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import KpiCard from '../components/KpiCard';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatCurrency, formatDate, formatNumber, monthStartIso, todayIso } from '../utils/formatters';
import { formatPanLabel } from '../utils/panDisplay';

export default function ExpensesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const canRecordExpense = user?.role === 'MANAGER';
  const [expenses, setExpenses] = useState([]);
  const [categories, setCategories] = useState([]);
  const [saltpans, setSaltpans] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [form, setForm] = useState({
    expenseDate: todayIso(),
    categoryId: '',
    saltpanId: '',
    description: '',
    amount: '',
    paymentMethod: 'BANK_TRANSFER',
    referenceNumber: '',
    vendorName: '',
    remarks: '',
  });

  useEffect(() => {
    Promise.all([
      axiosClient.get('/expense-categories'),
      axiosClient.get('/saltpans?limit=100'),
    ]).then(([cRes, pRes]) => {
      const cats = cRes.data.data || [];
      setCategories(cats);
      setSaltpans(pRes.data.data || []);
      if (cats[0]) setForm((f) => ({ ...f, categoryId: cats[0].CategoryId }));
    }).catch(() => {});
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const reqs = [axiosClient.get('/expenses?limit=50')];
      if (['SUPERVISOR', 'MANAGER', 'MD', 'PA'].includes(user?.role)) {
        reqs.push(axiosClient.get(`/expenses/cost-per-mt?startDate=${monthStartIso()}&endDate=${todayIso()}`));
      }
      const [eRes, sRes] = await Promise.all(reqs);
      setExpenses(eRes.data.data || []);
      if (sRes) setSummary(sRes.data.data);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user?.role, toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post('/expenses', {
        expenseDate: form.expenseDate,
        categoryId: Number(form.categoryId),
        saltpanId: form.saltpanId ? Number(form.saltpanId) : null,
        description: form.description,
        amount: Number(form.amount),
        paymentMethod: form.paymentMethod,
        referenceNumber: form.referenceNumber || null,
        vendorName: form.vendorName || null,
        remarks: form.remarks || null,
      });
      toast.success('Operating expense recorded');
      setModalOpen(false);
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const cs = summary?.costSummary || {};

  return (
    <div>
      <PageHeader
        title={canRecordExpense ? 'Operating Accounts & Expenses' : 'Financial Performance — Read Only'}
        subtitle={canRecordExpense
          ? 'Record operating expenses and review production cost per MT.'
          : 'View operating expenses, production cost per MT, and financial performance.'}
        actions={canRecordExpense && (
          <button type="button" className="btn btn-teal" onClick={() => setModalOpen(true)}>
            <Plus size={15} /> Record Expense
          </button>
        )}
      />

      {summary && (
        <>
          <div className="alert-banner info">
            {summary.accountingNote}
          </div>
          <div className="kpi-grid">
            <KpiCard label="Period Operating Expenses" value={formatCurrency(cs.OperatingProductionExpenses)} icon={IndianRupee} variant="navy" />
            <KpiCard label="Attendance Wage Total" value={formatCurrency(cs.AttendanceLabourWageTotal)} icon={IndianRupee} />
            <KpiCard label="Salt Production (Period)" value={`${formatNumber(cs.TotalSaltProductionMT, 2)} MT`} />
            <KpiCard label="Production Cost / MT (Salt)" value={formatCurrency(cs.CostPerMTSaltOnly)} meta={`Combined Salt+Gypsum: ${formatCurrency(cs.CostPerMTCombined)}/MT`} icon={IndianRupee} />
          </div>
        </>
      )}

      <div className="card">
        <DataTable
          keyField="ExpenseId"
          loading={loading}
          rows={expenses}
          columns={[
            { key: 'ExpenseNumber', label: 'Expense #' },
            { key: 'ExpenseDate', label: 'Date', render: (r) => formatDate(r.ExpenseDate) },
            { key: 'CategoryName', label: 'Category' },
            { key: 'PanNumber', label: 'Saltpan', render: (r) => r.PanNumber || 'Plant Common' },
            { key: 'Description', label: 'Description' },
            { key: 'PaymentMethod', label: 'Method' },
            { key: 'Amount', label: 'Amount', align: 'right', render: (r) => <strong>{formatCurrency(r.Amount)}</strong> },
            { key: 'EnteredByName', label: 'Entered By' },
            { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
          ]}
        />
      </div>

      {canRecordExpense && <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title="Record Operating Expense">
        <form onSubmit={handleSubmit}>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Date *</label>
              <input type="date" className="form-control" required value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Expense Category *</label>
              <select className="form-control" required value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
                {categories.map((c) => <option key={c.CategoryId} value={c.CategoryId}>{c.CategoryName}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Saltpan (Optional)</label>
              <select className="form-control" value={form.saltpanId} onChange={(e) => setForm({ ...form, saltpanId: e.target.value })}>
                <option value="">Common / Plant Overhead</option>
                {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Amount (INR) *</label>
              <input type="number" step="0.01" min="0.01" className="form-control" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Payment Method *</label>
              <select className="form-control" value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}>
                <option value="BANK_TRANSFER">Bank Transfer</option>
                <option value="CASH">Cash</option>
                <option value="UPI">UPI</option>
                <option value="CHEQUE">Cheque</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Reference / Bill #</label>
              <input className="form-control" value={form.referenceNumber} onChange={(e) => setForm({ ...form, referenceNumber: e.target.value })} />
            </div>
            <div className="form-group full">
              <label className="form-label">Description *</label>
              <input className="form-control" required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Vendor Name</label>
              <input className="form-control" value={form.vendorName} onChange={(e) => setForm({ ...form, vendorName: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Remarks</label>
              <input className="form-control" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
            </div>
          </div>
          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-teal">Save Expense</button>
          </div>
        </form>
      </Modal>}
    </div>
  );
}
