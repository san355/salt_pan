import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CalendarClock, Camera, Edit3, Plus, Receipt, Trash2, Truck, Zap } from 'lucide-react';
import axiosClient, { getErrorMessage, resolveAssetUrl } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import CameraCaptureModal from '../components/CameraCaptureModal';
import { formatCurrency, formatDate, todayIso } from '../utils/formatters';

const EMPTY_MAINTENANCE_FORM = () => ({
  machineId: '',
  maintainedDate: todayIso(),
  nextMaintenanceDate: '',
  repairCost: '',
  remarks: '',
});

const EMPTY_EB_FORM = () => ({
  readingDate: todayIso(),
  meterName: '',
  areaLocation: '',
  plotName: '',
  photoUrl: '',
  previousReading: '',
  currentReading: '',
  ratePerUnit: '',
  remarks: '',
});

const EMPTY_LORRY_FORM = () => ({
  entryDate: todayIso(),
  customerId: '',
  customerName: '',
  unloadingPoint: '',
  lorryInCount: '0',
  lorryOutCount: '0',
  totalQuantityMT: '',
  remarks: '',
});

export default function OtherExpensesPage() {
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab') || 'other';
  const activeTab = ['other', 'maintenance', 'eb-readings', 'lorry-entry'].includes(rawTab) ? rawTab : 'other';

  const [rows, setRows] = useState([]);
  const [machines, setMachines] = useState([]);
  const [machineLogs, setMachineLogs] = useState([]);
  const [ebRows, setEbRows] = useState([]);
  const [lorryRows, setLorryRows] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingMaint, setSavingMaint] = useState(false);
  const [savingEb, setSavingEb] = useState(false);
  const [savingLorry, setSavingLorry] = useState(false);
  const [editingLorryId, setEditingLorryId] = useState(null);
  const [lorryForm, setLorryForm] = useState(EMPTY_LORRY_FORM);
  const [lorryDetails, setLorryDetails] = useState([]);

  const syncLorryDetails = (inVal, outVal) => {
    const total = Math.max(0, (parseInt(inVal || '0', 10) || 0) + (parseInt(outVal || '0', 10) || 0));
    setLorryDetails((prev) => {
      const next = [...prev];
      while (next.length < total) next.push({ lorryNumber: '', driverName: '', driverPhone: '' });
      return next.slice(0, total);
    });
  };

  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ expenseName: '', cost: '' });

  const [maintForm, setMaintForm] = useState(EMPTY_MAINTENANCE_FORM);

  const [editingEbId, setEditingEbId] = useState(null);
  const [ebForm, setEbForm] = useState(EMPTY_EB_FORM);
  const [uploadingEbPhoto, setUploadingEbPhoto] = useState(false);
  const [ebCameraOpen, setEbCameraOpen] = useState(false);

  const switchTab = (tabKey) => {
    setSearchParams({ tab: tabKey });
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [expRes, machRes, logRes, ebRes, lorryRes, custRes] = await Promise.all([
        axiosClient.get('/other-expenses').catch(() => ({ data: { data: [] } })),
        axiosClient.get('/machines?limit=200').catch(() => ({ data: { data: [] } })),
        axiosClient.get('/machine-status-logs?limit=200').catch(() => ({ data: { data: [] } })),
        axiosClient.get('/eb-readings').catch(() => ({ data: { data: [] } })),
        axiosClient.get('/trade/lorry-entries').catch(() => ({ data: { data: [] } })),
        axiosClient.get('/customers?limit=200').catch(() => ({ data: { data: [] } })),
      ]);
      setRows(expRes.data?.data || []);
      setMachineLogs(logRes.data?.data || []);
      setEbRows(ebRes.data?.data || []);
      setLorryRows(lorryRes.data?.data || []);
      setCustomers(custRes.data?.data || []);
      const machList = machRes.data?.data || [];
      setMachines(machList);
      setMaintForm((prev) => {
        if (prev.machineId && machList.some((m) => String(m.MachineId) === String(prev.machineId))) {
          return prev;
        }
        return machList.length > 0 ? { ...prev, machineId: String(machList[0].MachineId) } : prev;
      });
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const totalCost = useMemo(() => rows.reduce((sum, r) => sum + Number(r.Cost || 0), 0), [rows]);
  const totalMaintCost = useMemo(() => machineLogs.reduce((sum, r) => sum + Number(r.RepairCost || 0), 0), [machineLogs]);
  const totalEbCost = useMemo(() => ebRows.reduce((sum, r) => sum + Number(r.TotalCost || 0), 0), [ebRows]);
  const totalEbUnits = useMemo(() => ebRows.reduce((sum, r) => sum + Number(r.UnitsConsumed || 0), 0), [ebRows]);
  const totalLorryIn = useMemo(() => lorryRows.reduce((sum, r) => sum + Number(r.LorryInCount || 0), 0), [lorryRows]);
  const totalLorryOut = useMemo(() => lorryRows.reduce((sum, r) => sum + Number(r.LorryOutCount || 0), 0), [lorryRows]);
  const totalLorryQty = useMemo(() => lorryRows.reduce((sum, r) => sum + Number(r.TotalQuantityMT || 0), 0), [lorryRows]);
  const selectedMachine = machines.find((m) => String(m.MachineId) === String(maintForm.machineId));

  const ebPreviewUnits = useMemo(() => {
    const prev = Number(ebForm.previousReading || 0);
    const curr = Number(ebForm.currentReading || 0);
    if (!Number.isFinite(prev) || !Number.isFinite(curr) || curr < prev) return 0;
    return Number((curr - prev).toFixed(2));
  }, [ebForm.previousReading, ebForm.currentReading]);

  const ebPreviewCost = useMemo(() => {
    const rate = Number(ebForm.ratePerUnit || 0);
    if (!Number.isFinite(rate) || rate < 0) return 0;
    return Number((ebPreviewUnits * rate).toFixed(2));
  }, [ebPreviewUnits, ebForm.ratePerUnit]);

  // ── Other Expenses CRUD ──────────────────────────────────
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    const expenseName = form.expenseName.trim();
    const cost = Number(form.cost);
    if (!expenseName) return toast.error('Please enter expense name');
    if (!Number.isFinite(cost) || cost < 0) return toast.error('Please enter a valid cost');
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
    setForm({ expenseName: row.ExpenseName || '', cost: row.Cost != null ? String(row.Cost) : '' });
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

  // ── Machinery Maintenance ────────────────────────────────
  const handleSaveMaintenance = async (e) => {
    e.preventDefault();
    if (!maintForm.machineId) return toast.error('Please choose a machine.');
    setSavingMaint(true);
    try {
      const payload = {
        maintainedDate: maintForm.maintainedDate || todayIso(),
        nextMaintenanceDate: maintForm.nextMaintenanceDate || null,
        repairCost: maintForm.repairCost !== '' ? Number(maintForm.repairCost) : 0,
        remarks: maintForm.remarks.trim() || null,
      };
      await axiosClient.post(`/machines/${maintForm.machineId}/mark-maintained`, payload);
      toast.success('Maintenance entry saved and synced to Machinery, Expenses & MD Dashboard.');
      setMaintForm((prev) => ({ ...EMPTY_MAINTENANCE_FORM(), machineId: prev.machineId }));
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingMaint(false);
    }
  };

  // ── EB Readings CRUD ─────────────────────────────────────
  const handleEbPhotoUpload = async (file) => {
    if (!file) return;
    setUploadingEbPhoto(true);
    try {
      const fd = new FormData();
      fd.append('photo', file);
      const up = await axiosClient.post('/pan-operations/upload-photo?folder=eb&kind=eb', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const url = up.data?.data?.url || '';
      if (url) {
        setEbForm((prev) => ({ ...prev, photoUrl: url }));
        toast.success('EB photo uploaded');
      }
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setUploadingEbPhoto(false);
    }
  };

  const handleSubmitEb = async (e) => {
    e.preventDefault();
    if (savingEb) return;
    const meterName = ebForm.meterName.trim();
    const prev = Number(ebForm.previousReading);
    const curr = Number(ebForm.currentReading);
    const rate = Number(ebForm.ratePerUnit || 0);
    if (!meterName) return toast.error('Please enter EB No');
    if (!Number.isFinite(prev) || prev < 0) return toast.error('Enter valid previous reading');
    if (!Number.isFinite(curr) || curr < prev) return toast.error('Current reading must be >= previous reading');
    if (!Number.isFinite(rate) || rate < 0) return toast.error('Enter valid rate per unit');

    setSavingEb(true);
    try {
      const payload = {
        readingDate: ebForm.readingDate || todayIso(),
        meterName,
        areaLocation: ebForm.areaLocation.trim() || null,
        plotName: ebForm.plotName.trim() || null,
        photoUrl: ebForm.photoUrl || null,
        previousReading: prev,
        currentReading: curr,
        ratePerUnit: rate,
        remarks: ebForm.remarks.trim() || null,
      };
      if (editingEbId) {
        await axiosClient.put(`/eb-readings/${editingEbId}`, payload);
        toast.success('EB reading updated');
      } else {
        await axiosClient.post('/eb-readings', payload);
        toast.success('EB reading saved');
      }
      setEditingEbId(null);
      setEbForm(EMPTY_EB_FORM());
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingEb(false);
    }
  };

  const handleEditEb = (row) => {
    setEditingEbId(row.EbReadingId);
    setEbForm({
      readingDate: row.ReadingDate ? String(row.ReadingDate).slice(0, 10) : todayIso(),
      meterName: row.MeterName || '',
      areaLocation: row.AreaLocation || '',
      plotName: row.PlotName || '',
      photoUrl: row.PhotoUrl || '',
      previousReading: row.PreviousReading != null ? String(row.PreviousReading) : '',
      currentReading: row.CurrentReading != null ? String(row.CurrentReading) : '',
      ratePerUnit: row.RatePerUnit != null ? String(row.RatePerUnit) : '',
      remarks: row.Remarks || '',
    });
  };

  const handleDeleteEb = async (row) => {
    if (!row?.EbReadingId || savingEb) return;
    if (!window.confirm(`Delete EB reading for "${row.MeterName}"?`)) return;
    setSavingEb(true);
    try {
      await axiosClient.delete(`/eb-readings/${row.EbReadingId}`);
      toast.success('EB reading deleted');
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingEb(false);
    }
  };

  // ── Lorry Entry CRUD ─────────────────────────────────────
  const handleSaveLorry = async (e) => {
    e.preventDefault();
    if (!lorryForm.customerId && !lorryForm.customerName.trim()) {
      return toast.error('Please select or enter a customer name.');
    }
    setSavingLorry(true);
    try {
      const cust = customers.find((c) => String(c.CustomerId) === String(lorryForm.customerId));
      const payload = {
        entryDate: lorryForm.entryDate || todayIso(),
        customerId: lorryForm.customerId ? Number(lorryForm.customerId) : null,
        customerName: cust?.CustomerName || lorryForm.customerName.trim(),
        unloadingPoint: lorryForm.unloadingPoint.trim() || null,
        lorryInCount: Number(lorryForm.lorryInCount || 0),
        lorryOutCount: Number(lorryForm.lorryOutCount || 0),
        totalQuantityMT: Number(lorryForm.totalQuantityMT || 0),
        lorryDetails: lorryDetails.filter((d) => d.lorryNumber || d.driverName || d.driverPhone),
        remarks: lorryForm.remarks.trim() || null,
      };
      if (editingLorryId) {
        await axiosClient.put(`/trade/lorry-entries/${editingLorryId}`, payload);
        toast.success('Lorry entry updated');
      } else {
        await axiosClient.post('/trade/lorry-entries', payload);
        toast.success('Lorry entry saved');
      }
      setEditingLorryId(null);
      setLorryForm(EMPTY_LORRY_FORM());
      setLorryDetails([]);
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingLorry(false);
    }
  };

  const handleEditLorry = (row) => {
    setEditingLorryId(row.LorryEntryId);
    setLorryForm({
      entryDate: row.EntryDate ? String(row.EntryDate).slice(0, 10) : todayIso(),
      customerId: row.CustomerId ? String(row.CustomerId) : '',
      customerName: row.CustomerName || '',
      unloadingPoint: row.UnloadingPoint || '',
      lorryInCount: String(row.LorryInCount ?? 0),
      lorryOutCount: String(row.LorryOutCount ?? 0),
      totalQuantityMT: row.TotalQuantityMT != null ? String(Number(row.TotalQuantityMT)) : '',
      remarks: row.Remarks || '',
    });
    let parsed = [];
    try {
      parsed = row.LorryDetailsJson ? JSON.parse(row.LorryDetailsJson) : [];
    } catch {
      parsed = [];
    }
    setLorryDetails(Array.isArray(parsed) ? parsed : []);
  };

  const handleDeleteLorry = async (row) => {
    if (!window.confirm(`Delete lorry entry for "${row.CustomerName}"?`)) return;
    try {
      await axiosClient.delete(`/trade/lorry-entries/${row.LorryEntryId}`);
      toast.success('Lorry entry deleted');
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Expenses"
        subtitle="Manage Other Expenses, Machinery Maintenance costs, and EB Readings."
      />

      <div className="tab-bar">
        <button
          type="button"
          className={`tab-btn ${activeTab === 'other' ? 'active' : ''}`}
          onClick={() => switchTab('other')}
        >
          <Receipt size={14} style={{ display: 'inline', marginRight: 6 }} />
          Other Expenses
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'maintenance' ? 'active' : ''}`}
          onClick={() => switchTab('maintenance')}
        >
          <CalendarClock size={14} style={{ display: 'inline', marginRight: 6 }} />
          Machinery Maintenance
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'eb-readings' ? 'active' : ''}`}
          onClick={() => switchTab('eb-readings')}
        >
          <Zap size={14} style={{ display: 'inline', marginRight: 6 }} />
          EB Readings
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'lorry-entry' ? 'active' : ''}`}
          onClick={() => switchTab('lorry-entry')}
        >
          <Truck size={14} style={{ display: 'inline', marginRight: 6 }} />
          Lorry Entry
        </button>
      </div>

      {/* ── Sub-module 1: Other Expenses ── */}
      {activeTab === 'other' && (
        <>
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
        </>
      )}

      {/* ── Sub-module 2: Machinery Maintenance ── */}
      {activeTab === 'maintenance' && (
        <>
          <div className="card">
            <div className="card-header">
              <span className="card-title"><CalendarClock size={15} /> Machinery Maintenance Entry</span>
              <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Syncs Cost to Expenses &amp; MD Dashboard</span>
            </div>
            <div className="card-body">
              <form onSubmit={handleSaveMaintenance}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
                  <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                    <label className="form-label">Choose Machine *</label>
                    <select
                      className="form-control"
                      value={maintForm.machineId}
                      onChange={(e) => setMaintForm({ ...maintForm, machineId: e.target.value })}
                      required
                    >
                      {machines.length === 0 && <option value="">No machines available</option>}
                      {machines.map((m) => (
                        <option key={m.MachineId} value={m.MachineId}>
                          {m.MachineCode} — {m.MachineName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="form-group">
                    <label className="form-label">Last Maintenance Date *</label>
                    <input
                      type="date"
                      className="form-control"
                      value={maintForm.maintainedDate}
                      onChange={(e) => setMaintForm({ ...maintForm, maintainedDate: e.target.value })}
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label className="form-label">Next Maintenance Date</label>
                    <input
                      type="date"
                      className="form-control"
                      value={maintForm.nextMaintenanceDate}
                      onChange={(e) => setMaintForm({ ...maintForm, nextMaintenanceDate: e.target.value })}
                    />
                  </div>

                  <div className="form-group">
                    <label className="form-label">Maintenance Cost (₹)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      className="form-control"
                      placeholder="0.00"
                      value={maintForm.repairCost}
                      onChange={(e) => setMaintForm({ ...maintForm, repairCost: e.target.value })}
                    />
                  </div>

                  <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                    <label className="form-label">Remarks (Optional)</label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="Service notes"
                      value={maintForm.remarks}
                      onChange={(e) => setMaintForm({ ...maintForm, remarks: e.target.value })}
                    />
                  </div>
                </div>

                {selectedMachine && (
                  <div
                    className="mt-3"
                    style={{
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: 'var(--color-bg)',
                      border: '1px solid var(--color-border)',
                      fontSize: 12.5,
                      display: 'flex',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 8,
                    }}
                  >
                    <span>Last Maint: <strong>{formatDate(selectedMachine.LastMaintenanceDate)}</strong></span>
                    <span>Next Maint: <strong>{formatDate(selectedMachine.NextMaintenanceDueDate)}</strong></span>
                    <span>Total Maint. Cost: <strong>{formatCurrency(selectedMachine.CumulativeRepairCost)}</strong></span>
                  </div>
                )}

                <div className="mt-3" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="submit" className="btn btn-primary" disabled={savingMaint || machines.length === 0}>
                    <CalendarClock size={14} /> {savingMaint ? 'Saving Maintenance...' : 'Save Maintenance'}
                  </button>
                </div>
              </form>
            </div>
          </div>

          <div className="card">
            <div className="card-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <span className="card-title">Machinery Maintenance History ({machineLogs.length})</span>
              <strong style={{ color: '#0f766e', fontSize: 13.5 }}>
                Total Maint. Cost: {formatCurrency(totalMaintCost)}
              </strong>
            </div>
            <DataTable
              keyField="StatusLogId"
              loading={loading}
              rows={machineLogs}
              emptyMessage="No machinery maintenance records found."
              columns={[
                { key: 'EntryDate', label: 'Date', render: (r) => formatDate(r.EntryDate || r.CreatedAt) },
                { key: 'MachineCode', label: 'Machinery No', render: (r) => <strong>{r.MachineCode}</strong> },
                { key: 'MachineName', label: 'Machine' },
                { key: 'InUseCount', label: 'In Use', align: 'right' },
                { key: 'IssueNotWorkingCount', label: 'Not Working', align: 'right' },
                { key: 'GivenForRepairCount', label: 'Sent Repair', align: 'right' },
                { key: 'RepairCost', label: 'Maint. Cost', align: 'right', render: (r) => <strong style={{ color: '#0f766e' }}>{formatCurrency(r.RepairCost)}</strong> },
                { key: 'RepairStatus', label: 'Status', render: (r) => r.RepairStatus || '—' },
                { key: 'Remarks', label: 'Remarks', render: (r) => r.IssueDetails || r.Remarks || '—' },
              ]}
            />
          </div>
        </>
      )}

      {/* ── Sub-module 3: EB Readings ── */}
      {activeTab === 'eb-readings' && (
        <>
          <div className="card">
            <div className="card-header">
              <span className="card-title"><Zap size={15} /> {editingEbId ? 'Edit EB Reading' : 'Add EB Reading'}</span>
            </div>
            <form onSubmit={handleSubmitEb} className="card-body">
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">Reading Date *</label>
                  <input
                    type="date"
                    required
                    className="form-control"
                    value={ebForm.readingDate}
                    onChange={(e) => setEbForm({ ...ebForm, readingDate: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">EB No *</label>
                  <input
                    type="text"
                    required
                    className="form-control"
                    placeholder="e.g. EB-001"
                    value={ebForm.meterName}
                    onChange={(e) => setEbForm({ ...ebForm, meterName: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Area / Location</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. KKS"
                    value={ebForm.areaLocation}
                    onChange={(e) => setEbForm({ ...ebForm, areaLocation: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Plot</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. North Plot"
                    value={ebForm.plotName}
                    onChange={(e) => setEbForm({ ...ebForm, plotName: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Previous Reading *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    className="form-control"
                    placeholder="0"
                    value={ebForm.previousReading}
                    onChange={(e) => setEbForm({ ...ebForm, previousReading: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Current Reading *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    className="form-control"
                    placeholder="0"
                    value={ebForm.currentReading}
                    onChange={(e) => setEbForm({ ...ebForm, currentReading: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Rate per Unit (₹) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    className="form-control"
                    placeholder="0.00"
                    value={ebForm.ratePerUnit}
                    onChange={(e) => setEbForm({ ...ebForm, ratePerUnit: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Units Consumed (Auto)</label>
                  <input
                    type="text"
                    readOnly
                    className="form-control"
                    style={{ background: '#f8fafc', fontWeight: 700 }}
                    value={ebPreviewUnits}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Total Cost (Auto)</label>
                  <input
                    type="text"
                    readOnly
                    className="form-control"
                    style={{ background: '#f8fafc', fontWeight: 700, color: '#0f766e' }}
                    value={formatCurrency(ebPreviewCost)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">EB Reading Photo (Camera Only)</label>
                  <div className="flex-gap" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={uploadingEbPhoto}
                      onClick={() => setEbCameraOpen(true)}
                    >
                      <Camera size={14} /> {uploadingEbPhoto ? 'Saving...' : 'Open Camera'}
                    </button>
                    {ebForm.photoUrl && (
                      <a href={resolveAssetUrl(ebForm.photoUrl)} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                        <img src={resolveAssetUrl(ebForm.photoUrl)} alt="EB Reading" style={{ width: 38, height: 38, objectFit: 'cover', borderRadius: 4, border: '1px solid #cbd5e1' }} />
                        <span>View</span>
                      </a>
                    )}
                  </div>
                </div>
                <div className="form-group full">
                  <label className="form-label">Remarks (Optional)</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="EB meter notes"
                    value={ebForm.remarks}
                    onChange={(e) => setEbForm({ ...ebForm, remarks: e.target.value })}
                  />
                </div>
              </div>
              <div className="flex-gap" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
                {editingEbId && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => { setEditingEbId(null); setEbForm(EMPTY_EB_FORM()); }}
                  >
                    Cancel
                  </button>
                )}
                <button type="submit" className="btn btn-primary" disabled={savingEb}>
                  <Plus size={14} /> {savingEb ? 'Saving...' : editingEbId ? 'Update EB Reading' : 'Save EB Reading'}
                </button>
              </div>
            </form>
          </div>

          <div className="card">
            <div className="card-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <span className="card-title">EB Readings History ({ebRows.length})</span>
              <div className="flex-gap" style={{ fontSize: 13 }}>
                <span>Total Units: <strong>{totalEbUnits.toFixed(2)}</strong></span>
                <strong style={{ color: '#0f766e' }}>Total Cost: {formatCurrency(totalEbCost)}</strong>
              </div>
            </div>
            <DataTable
              keyField="EbReadingId"
              loading={loading}
              rows={ebRows}
              emptyMessage="No EB readings recorded yet."
              columns={[
                { key: 'ReadingDate', label: 'Date', render: (r) => formatDate(r.ReadingDate) },
                { key: 'MeterName', label: 'EB No', render: (r) => <strong>{r.MeterName}</strong> },
                { key: 'AreaLocation', label: 'Area', render: (r) => r.AreaLocation || '-' },
                { key: 'PlotName', label: 'Plot', render: (r) => r.PlotName || '-' },
                {
                  key: 'PhotoUrl',
                  label: 'Photo',
                  render: (r) => r.PhotoUrl ? (
                    <a href={resolveAssetUrl(r.PhotoUrl)} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
                      <img src={resolveAssetUrl(r.PhotoUrl)} alt="EB" style={{ width: 34, height: 34, objectFit: 'cover', borderRadius: 4, border: '1px solid #cbd5e1' }} />
                      <span>View</span>
                    </a>
                  ) : '-',
                },
                { key: 'PreviousReading', label: 'Prev', align: 'right' },
                { key: 'CurrentReading', label: 'Curr', align: 'right' },
                { key: 'UnitsConsumed', label: 'Units', align: 'right', render: (r) => <strong>{r.UnitsConsumed}</strong> },
                { key: 'RatePerUnit', label: 'Rate', align: 'right', render: (r) => formatCurrency(r.RatePerUnit) },
                { key: 'TotalCost', label: 'Total Cost', align: 'right', render: (r) => <strong style={{ color: '#0f766e' }}>{formatCurrency(r.TotalCost)}</strong> },
                {
                  key: 'actions',
                  label: 'Actions',
                  render: (r) => (
                    <div className="flex-gap">
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => handleEditEb(r)}>
                        <Edit3 size={13} /> Edit
                      </button>
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => handleDeleteEb(r)}>
                        <Trash2 size={13} /> Delete
                      </button>
                    </div>
                  ),
                },
              ]}
            />
          </div>
        </>
      )}
      {/* ── Sub-module 4: Lorry Entry ── */}
      {activeTab === 'lorry-entry' && (
        <>
          <div className="card">
            <div className="card-header">
              <span className="card-title"><Truck size={15} /> {editingLorryId ? 'Edit Lorry Entry' : 'Add Lorry Entry'}</span>
            </div>
            <form onSubmit={handleSaveLorry} className="card-body">
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">Date *</label>
                  <input
                    type="date"
                    required
                    className="form-control"
                    value={lorryForm.entryDate}
                    onChange={(e) => setLorryForm({ ...lorryForm, entryDate: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Customer Name *</label>
                  <select
                    required
                    className="form-control"
                    value={lorryForm.customerId}
                    onChange={(e) => {
                      const cid = e.target.value;
                      const found = customers.find((c) => String(c.CustomerId) === String(cid));
                      setLorryForm({ ...lorryForm, customerId: cid, customerName: found?.CustomerName || '' });
                    }}
                  >
                    <option value="">-- Select Customer --</option>
                    {customers.map((c) => (
                      <option key={c.CustomerId} value={c.CustomerId}>{c.CustomerName}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Unloading Point</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Destination / unloading point"
                    value={lorryForm.unloadingPoint}
                    onChange={(e) => setLorryForm({ ...lorryForm, unloadingPoint: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Lorry Empty In Count</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    className="form-control"
                    value={lorryForm.lorryInCount}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLorryForm({ ...lorryForm, lorryInCount: val });
                      syncLorryDetails(val, lorryForm.lorryOutCount);
                    }}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Stock Lorry Out Count</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    className="form-control"
                    value={lorryForm.lorryOutCount}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLorryForm({ ...lorryForm, lorryOutCount: val });
                      syncLorryDetails(lorryForm.lorryInCount, val);
                    }}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Total Product Quantity (MT) *</label>
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    required
                    className="form-control"
                    placeholder="0"
                    value={lorryForm.totalQuantityMT}
                    onChange={(e) => setLorryForm({ ...lorryForm, totalQuantityMT: e.target.value })}
                  />
                </div>
                <div className="form-group full">
                  <label className="form-label">Remarks (Optional)</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Notes"
                    value={lorryForm.remarks}
                    onChange={(e) => setLorryForm({ ...lorryForm, remarks: e.target.value })}
                  />
                </div>
              </div>

              {lorryDetails.length > 0 && (
                <div className="mt-4" style={{ padding: 12, borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                  <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8, color: '#0f2942' }}>
                    Lorry In &amp; Out Details ({lorryDetails.length} Lorr{lorryDetails.length === 1 ? 'y' : 'ies'})
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {lorryDetails.map((ld, idx) => (
                      <div key={idx} style={{ display: 'grid', gridTemplateColumns: '60px repeat(3, minmax(0, 1fr))', gap: 8, alignItems: 'center' }}>
                        <span style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>
                          {idx < (parseInt(lorryForm.lorryInCount || '0', 10) || 0) ? `In #${idx + 1}` : `Out #${idx + 1 - (parseInt(lorryForm.lorryInCount || '0', 10) || 0)}`}
                        </span>
                        <input
                          type="text"
                          className="form-control"
                          placeholder="Lorry Number"
                          value={ld.lorryNumber}
                          onChange={(e) => setLorryDetails((arr) => arr.map((x, i) => (i === idx ? { ...x, lorryNumber: e.target.value.toUpperCase() } : x)))}
                        />
                        <input
                          type="text"
                          className="form-control"
                          placeholder="Driver Name"
                          value={ld.driverName}
                          onChange={(e) => setLorryDetails((arr) => arr.map((x, i) => (i === idx ? { ...x, driverName: e.target.value } : x)))}
                        />
                        <input
                          type="text"
                          className="form-control"
                          placeholder="Driver Phone"
                          value={ld.driverPhone}
                          onChange={(e) => setLorryDetails((arr) => arr.map((x, i) => (i === idx ? { ...x, driverPhone: e.target.value } : x)))}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex-gap mt-3" style={{ justifyContent: 'flex-end' }}>
                {editingLorryId && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => { setEditingLorryId(null); setLorryForm(EMPTY_LORRY_FORM()); setLorryDetails([]); }}
                  >
                    Cancel
                  </button>
                )}
                <button type="submit" className="btn btn-primary" disabled={savingLorry}>
                  <Plus size={14} /> {savingLorry ? 'Saving...' : editingLorryId ? 'Update Lorry Entry' : 'Save Lorry Entry'}
                </button>
              </div>
            </form>
          </div>

          <div className="card">
            <div className="card-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <span className="card-title">Lorry Entry History ({lorryRows.length})</span>
              <div className="flex-gap" style={{ fontSize: 13 }}>
                <span>In: <strong>{totalLorryIn}</strong></span>
                <span>Out: <strong>{totalLorryOut}</strong></span>
                <strong style={{ color: '#0f766e' }}>
                  Total Qty: {Number(totalLorryQty).toLocaleString('en-IN', { maximumFractionDigits: 3 })} MT
                </strong>
              </div>
            </div>
            <DataTable
              keyField="LorryEntryId"
              loading={loading}
              rows={lorryRows}
              emptyMessage="No lorry entries recorded yet."
              columns={[
                { key: 'EntryDate', label: 'Date', render: (r) => formatDate(r.EntryDate) },
                { key: 'CustomerName', label: 'Customer Name', render: (r) => <strong>{r.CustomerName}</strong> },
                { key: 'UnloadingPoint', label: 'Unloading Point', render: (r) => r.UnloadingPoint || '—' },
                { key: 'LorryInCount', label: 'Lorry In', align: 'right' },
                { key: 'LorryOutCount', label: 'Lorry Out', align: 'right' },
                {
                  key: 'LorryDetailsJson',
                  label: 'Lorry Details',
                  render: (r) => {
                    try {
                      const arr = r.LorryDetailsJson ? JSON.parse(r.LorryDetailsJson) : [];
                      if (!Array.isArray(arr) || arr.length === 0) return '—';
                      return arr.map((d) => [d.lorryNumber, d.driverName, d.driverPhone].filter(Boolean).join(' / ')).join(', ') || '—';
                    } catch {
                      return '—';
                    }
                  },
                },
                {
                  key: 'TotalQuantityMT',
                  label: 'Total Qty (MT)',
                  align: 'right',
                  render: (r) => <strong>{Number(r.TotalQuantityMT || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })}</strong>,
                },
                { key: 'Remarks', label: 'Remarks', render: (r) => r.Remarks || '—' },
                {
                  key: 'actions',
                  label: 'Actions',
                  render: (r) => (
                    <div className="flex-gap">
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => handleEditLorry(r)}>
                        <Edit3 size={13} /> Edit
                      </button>
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => handleDeleteLorry(r)}>
                        <Trash2 size={13} /> Delete
                      </button>
                    </div>
                  ),
                },
              ]}
            />
          </div>
        </>
      )}

      <CameraCaptureModal
        isOpen={ebCameraOpen}
        onClose={() => setEbCameraOpen(false)}
        onCapture={handleEbPhotoUpload}
        title="Capture EB Reading Photo"
      />
    </div>
  );
}
