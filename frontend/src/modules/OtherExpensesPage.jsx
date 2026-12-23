import { useCallback, useEffect, useState } from 'react';
import { Edit3, Plus, Receipt, Trash2 } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import DataTable from '../components/DataTable';
import { formatCurrency, formatDate } from '../utils/formatters';

export default function OtherExpensesPage() {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({
    expenseName: '',
    cost: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axiosClient.get('/other-expenses');
      setRows(res.data?.data || []);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const totalCost = rows.reduce((sum, r) => sum + Number(r.Cost || 0), 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    const expenseName = form.expenseName.trim();
    const cost = Number(form.cost);
    if (!expenseName) {
      toast.error('Please enter expense name');
      return;
    }
    if (!Number.isFinite(cost) || cost < 0) {
      toast.error('Please enter a valid cost');
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await axiosClient.put(`/other-expenses/${editingId}`, { expenseName, cost });
        toast.success('Other expense updated');
      } else {
        await axiosClient.post('/other-expenses', { expenseName, cost });
        toast.success('Other expense added');
      }
      setEditingId(null);
      setForm({ expenseName: '', cost: '' });
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (row) => {
    setEditingId(row.OtherExpenseId);
    setForm({
      expenseName: row.ExpenseName || '',
      cost: row.Cost != null ? String(row.Cost) : '',
    });
  };

  const handleDelete = async (row) => {
    if (!row?.OtherExpenseId || saving) return;
    if (!window.confirm(`Delete "${row.ExpenseName}"?`)) return;
    setSaving(true);
    try {
      await axiosClient.delete(`/other-expenses/${row.OtherExpenseId}`);
      toast.success('Other expense deleted');
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="card">
        <div className="card-header">
          <span className="card-title"><Receipt size={15} /> {editingId ? 'Edit Other Expense' : 'Add Other Expense'}</span>
        </div>
        <form onSubmit={handleSubmit} className="card-body">
          <div className="form-grid" style={{ alignItems: 'flex-end' }}>
            <div className="form-group">
              <label className="form-label">Expenses Name *</label>
              <input
                type="text"
                required
                className="form-control"
                placeholder="Enter expense name"
                value={form.expenseName}
                onChange={(e) => setForm((prev) => ({ ...prev, expenseName: e.target.value }))}
              />
            </div>
            <div className="form-group">
              <label className="form-label">Cost (₹) *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                className="form-control"
                placeholder="Enter cost"
                value={form.cost}
                onChange={(e) => setForm((prev) => ({ ...prev, cost: e.target.value }))}
              />
            </div>
            <div className="form-group">
              <div className="flex-gap">
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  <Plus size={14} /> {saving ? 'Saving...' : editingId ? 'Update Expense' : 'Add Expense'}
                </button>
                {editingId && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => { setEditingId(null); setForm({ expenseName: '', cost: '' }); }}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          </div>
        </form>
      </div>

      <div className="card">
        <div className="card-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <span className="card-title">Other Expenses List ({rows.length})</span>
          <strong style={{ color: '#0f766e', fontSize: 13.5 }}>
            Total Cost: {formatCurrency(totalCost)}
          </strong>
        </div>
        <DataTable
          keyField="OtherExpenseId"
          loading={loading}
          rows={rows}
          emptyMessage="No other expenses added yet."
          columns={[
            { key: 'ExpenseName', label: 'Expenses Name', render: (r) => <strong>{r.ExpenseName}</strong> },
            { key: 'Cost', label: 'Cost (₹)', align: 'right', render: (r) => <strong>{formatCurrency(r.Cost)}</strong> },
            { key: 'CreatedAt', label: 'Date Added', render: (r) => formatDate(r.CreatedAt) },
            {
              key: 'actions',
              label: 'Actions',
              render: (r) => (
                <div className="flex-gap">
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => handleEdit(r)}>
                    <Edit3 size={13} /> Edit
                  </button>
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => handleDelete(r)}>
                    <Trash2 size={13} /> Delete
                  </button>
                </div>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}
