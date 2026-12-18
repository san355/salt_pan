import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Boxes, CalendarClock, ClipboardPlus, RefreshCw, Trash2, Wrench } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import AdminUsersSettingsPage from './AdminUsersSettingsPage';
import { formatCurrency, formatDate, formatDateTime, formatNumber, todayIso } from '../utils/formatters';

const EMPTY_MACHINE_FORM = () => ({
  machineName: '',
  machineCode: '',
  machineType: 'NORMAL',
  purchaseDate: todayIso(),
  purchaseCost: '',
  totalCount: '1',
  location: '',
});

const EMPTY_MAINTENANCE_FORM = () => ({
  machineId: '',
  maintainedDate: todayIso(),
  nextMaintenanceDate: '',
  repairCost: '',
  remarks: '',
});

const EMPTY_STOCK_FORM = {
  productId: '',
  mode: 'SET',
  openingStockMT: '',
  reason: 'Master Form opening stock entry',
};

export default function MasterFormPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const isMd = user?.role === 'MD';
  const canManageSystemSettings = ['MD', 'MANAGER'].includes(user?.role);
  const [masterTab, setMasterTab] = useState(() => {
    const t = searchParams.get('tab');
    if (user?.role === 'MD' && t === 'users') return 'users';
    if (['MD', 'MANAGER'].includes(user?.role) && t === 'settings') return 'settings';
    if (t === 'machinery') return 'machinery';
    if (t === 'opening-stock') return 'opening-stock';
    return 'assets';
  });

  useEffect(() => {
    const t = searchParams.get('tab');
    if (isMd && t === 'users') setMasterTab('users');
    else if (canManageSystemSettings && t === 'settings') setMasterTab('settings');
    else if (t === 'machinery') setMasterTab('machinery');
    else if (t === 'opening-stock') setMasterTab('opening-stock');
    else setMasterTab('assets');
  }, [canManageSystemSettings, isMd, searchParams]);

  const [machines, setMachines] = useState([]);
  const [machineTypes, setMachineTypes] = useState([]);
  const [machineLogs, setMachineLogs] = useState([]);
  const [products, setProducts] = useState([]);
  const [stockRows, setStockRows] = useState([]);
  const [loading, setLoading] = useState(true);

  const [machineForm, setMachineForm] = useState(EMPTY_MACHINE_FORM);
  const [savingMachine, setSavingMachine] = useState(false);

  const [maintForm, setMaintForm] = useState(EMPTY_MAINTENANCE_FORM);
  const [savingMaint, setSavingMaint] = useState(false);

  const [stockForm, setStockForm] = useState(EMPTY_STOCK_FORM);
  const [savingStock, setSavingStock] = useState(false);
  const [subForm, setSubForm] = useState({ typeName: '', substituteCount: '1', description: '' });
  const [savingSub, setSavingSub] = useState(false);
  const [deletingMachineId, setDeletingMachineId] = useState(null);

  const handleDeleteMachine = async (machine) => {
    if (!machine?.MachineId || deletingMachineId) return;
    if (!window.confirm(`Delete machinery "${machine.MachineName}" (${machine.MachineCode})?`)) return;
    setDeletingMachineId(machine.MachineId);
    try {
      await axiosClient.delete(`/machines/${machine.MachineId}`);
      toast.success(`Machinery ${machine.MachineCode} deleted.`);
      await loadMasterData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setDeletingMachineId(null);
    }
  };

  const fetchNextMachineCode = useCallback(async () => {
    try {
      const res = await axiosClient.get('/machines/next-code');
      const nextCode = res.data?.data?.machineCode || '';
      setMachineForm((prev) => ({ ...prev, machineCode: nextCode }));
    } catch {
      /* keep current code if next-code endpoint fails transiently */
    }
  }, []);

  const loadMasterData = useCallback(async () => {
    setLoading(true);
    try {
      const [mRes, nRes, pRes, sRes, lRes, mtRes] = await Promise.all([
        axiosClient.get('/machines'),
        axiosClient.get('/machines/next-code'),
        axiosClient.get('/products', { params: { limit: 50 } }),
        axiosClient.get('/stock', { params: { scope: 'central' } }),
        axiosClient.get('/machine-status-logs', { params: { limit: 50 } }).catch(() => ({ data: { data: [] } })),
        axiosClient.get('/machine-types').catch(() => ({ data: { data: [] } })),
      ]);

      const machList = mRes.data?.data || [];
      setMachines(machList);
      setMachineLogs(lRes.data?.data || []);
      setMachineTypes(mtRes.data?.data || []);

      const nextCode = nRes.data?.data?.machineCode || '';
      setMachineForm((prev) => ({ ...prev, machineCode: nextCode }));

      setMaintForm((prev) => {
        if (prev.machineId && machList.some((m) => String(m.MachineId) === String(prev.machineId))) {
          return prev;
        }
        return machList.length > 0 ? { ...prev, machineId: String(machList[0].MachineId) } : prev;
      });

      const prodList = pRes.data?.data || [];
      setProducts(prodList);
      setStockRows(sRes.data?.data || []);

      setStockForm((prev) => {
        if (prev.productId || prodList.length === 0) return prev;
        return { ...prev, productId: String(prodList[0].ProductId) };
      });
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadMasterData();
  }, [loadMasterData]);

  const handleSaveMachine = async (e) => {
    e.preventDefault();
    if (!machineForm.machineName.trim()) {
      toast.error('Please enter Machinery Name.');
      return;
    }
    setSavingMachine(true);
    try {
      const payload = {
        machineName: machineForm.machineName.trim(),
        machineCode: machineForm.machineCode.trim() || undefined,
        machineType: machineForm.machineType || 'NORMAL',
        purchaseDate: machineForm.purchaseDate || todayIso(),
        purchaseCost: machineForm.purchaseCost !== '' ? Number(machineForm.purchaseCost) : 0,
        totalCount: machineForm.totalCount !== '' ? Math.max(1, Number(machineForm.totalCount)) : 1,
        location: machineForm.location.trim() || undefined,
      };
      const res = await axiosClient.post('/machines', payload);
      const created = res.data?.data;
      toast.success(
        `New machinery ${created?.MachineCode || payload.machineCode || ''} saved and synced across ERP.`
      );
      setMachineForm(EMPTY_MACHINE_FORM());
      if (created?.MachineId) {
        setMaintForm((prev) => ({ ...prev, machineId: String(created.MachineId) }));
      }
      await loadMasterData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingMachine(false);
    }
  };

  const handleSaveMaintenance = async (e) => {
    e.preventDefault();
    if (!maintForm.machineId) {
      toast.error('Please choose a machine.');
      return;
    }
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
      setMaintForm((prev) => ({
        ...EMPTY_MAINTENANCE_FORM(),
        machineId: prev.machineId,
      }));
      await loadMasterData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingMaint(false);
    }
  };

  const handleSaveSubMachine = async (e) => {
    e.preventDefault();
    if (!subForm.typeName.trim()) {
      toast.error('Please enter Machine Type / Substitute Name.');
      return;
    }
    setSavingSub(true);
    try {
      await axiosClient.post('/machine-types', {
        typeName: subForm.typeName.trim(),
        substituteCount: Number(subForm.substituteCount || 0),
        description: subForm.description.trim() || null,
      });
      toast.success('Substitute machinery added.');
      setSubForm({ typeName: '', substituteCount: '1', description: '' });
      await loadMasterData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingSub(false);
    }
  };

  const handleSaveOpeningStock = async (e) => {
    e.preventDefault();
    if (!stockForm.productId) {
      toast.error('Please select a product.');
      return;
    }
    const qty = Number(stockForm.openingStockMT);
    if (!Number.isFinite(qty) || qty < 0) {
      toast.error('Please enter a valid Opening Stock (MT >= 0).');
      return;
    }
    setSavingStock(true);
    try {
      const res = await axiosClient.post('/stock/opening', {
        productId: Number(stockForm.productId),
        openingStockMT: qty,
        mode: stockForm.mode,
        reason: stockForm.reason.trim() || 'Master Form opening stock entry',
      });
      const updated = res.data?.data;
      toast.success(
        `Opening stock synced (${updated?.ProductName || 'Product'}: Opening ${formatNumber(updated?.OpeningStockMT, 2)} MT · Closing ${formatNumber(updated?.ClosingStockMT, 2)} MT).`
      );
      setStockForm((prev) => ({ ...prev, openingStockMT: '' }));
      await loadMasterData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingStock(false);
    }
  };

  const selectedMachine = machines.find((m) => String(m.MachineId) === String(maintForm.machineId));
  const selectedStock = stockRows.find((r) => String(r.ProductId) === String(stockForm.productId));

  return (
    <div>
      <PageHeader
        title="Master Form"
        subtitle="Add new machinery, log machinery maintenance, and set opening stock — synced across Machinery, Inventory, Accounts & MD Dashboard"
        actions={masterTab === 'assets' && (
          <button type="button" className="btn btn-outline btn-sm" onClick={loadMasterData} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
        )}
      />

      {!searchParams.get('tab') && canManageSystemSettings && (
        <div className="tab-bar mb-4">
          <button
            type="button"
            className={`tab-btn ${masterTab === 'assets' ? 'active' : ''}`}
            onClick={() => {
              setMasterTab('assets');
              setSearchParams({});
            }}
          >
            Machinery, Maintenance &amp; Opening Stock
          </button>
          <button
            type="button"
            className={`tab-btn ${masterTab === 'settings' ? 'active' : ''}`}
            onClick={() => {
              setMasterTab('settings');
              setSearchParams({ tab: 'settings' });
            }}
          >
            System Settings
          </button>
          {isMd && (
            <button
              type="button"
              className={`tab-btn ${masterTab === 'users' ? 'active' : ''}`}
              onClick={() => {
                setMasterTab('users');
                setSearchParams({ tab: 'users' });
              }}
            >
              User Management (MD)
            </button>
          )}
        </div>
      )}

      {isMd && masterTab === 'users' ? (
        <AdminUsersSettingsPage embedded onlySection="users" />
      ) : canManageSystemSettings && masterTab === 'settings' ? (
        <AdminUsersSettingsPage embedded onlySection="settings" />
      ) : (
        <>

          {!isMd && (masterTab === 'assets' || masterTab === 'machinery') && (
            <div className="space-y-4 mb-4">
        {/* ── 1. New Machinery Entry Form ── */}
        <div className="card">
          <div className="card-header">
            <span className="card-title"><Wrench size={15} /> New Machinery Entry</span>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={fetchNextMachineCode}
              title="Regenerate next Machinery No"
            >
              <RefreshCw size={12} /> Auto No
            </button>
          </div>
          <div className="card-body">
            <form onSubmit={handleSaveMachine}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
                <div className="form-group">
                  <label className="form-label">Machinery Name *</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Submersible Pump 15HP"
                    value={machineForm.machineName}
                    onChange={(e) => setMachineForm({ ...machineForm, machineName: e.target.value })}
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Machinery No (Auto Generated)</label>
                  <input
                    type="text"
                    className="form-control"
                    value={machineForm.machineCode}
                    onChange={(e) => setMachineForm({ ...machineForm, machineCode: e.target.value })}
                    placeholder="SBM(2026/001)"
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Category *</label>
                  <select
                    className="form-control"
                    value={machineForm.machineType}
                    onChange={(e) => setMachineForm({ ...machineForm, machineType: e.target.value })}
                  >
                    <option value="NORMAL">Normal</option>
                    <option value="SUBSTITUTE">Substitute</option>
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Bought Date *</label>
                  <input
                    type="date"
                    className="form-control"
                    value={machineForm.purchaseDate}
                    onChange={(e) => setMachineForm({ ...machineForm, purchaseDate: e.target.value })}
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Cost (₹) *</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="form-control"
                    placeholder="0.00"
                    value={machineForm.purchaseCost}
                    onChange={(e) => setMachineForm({ ...machineForm, purchaseCost: e.target.value })}
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Units</label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    className="form-control"
                    value={machineForm.totalCount}
                    onChange={(e) => setMachineForm({ ...machineForm, totalCount: e.target.value })}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Area / Location (Optional)</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Area / Site"
                    value={machineForm.location}
                    onChange={(e) => setMachineForm({ ...machineForm, location: e.target.value })}
                  />
                </div>
              </div>

              <div className="mt-3" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-primary" disabled={savingMachine}>
                  <ClipboardPlus size={14} /> {savingMachine ? 'Saving Machinery...' : 'Save New Machinery'}
                </button>
              </div>
            </form>
          </div>
        </div>

        {/* ── 2. Machinery Maintenance Entry Form ── */}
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
                  <label className="form-label">Maintenance Date</label>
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
      </div>
          )}

      {/* ── 3. Opening Stock Entry Form ── */}
      {(masterTab === 'assets' || masterTab === 'opening-stock') && (
      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title"><Boxes size={15} /> Opening Stock Entry</span>
          <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Syncs to Inventory, Dispatch, Reports &amp; MD Dashboard</span>
        </div>
        <form onSubmit={handleSaveOpeningStock}>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Product *</label>
              <select
                className="form-control"
                value={stockForm.productId}
                onChange={(e) => setStockForm({ ...stockForm, productId: e.target.value })}
                required
              >
                {products.length === 0 && <option value="">Loading products...</option>}
                {products.map((p) => (
                  <option key={p.ProductId} value={p.ProductId}>
                    {p.ProductName} ({p.Unit || 'MT'})
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">Entry Mode</label>
              <select
                className="form-control"
                value={stockForm.mode}
                onChange={(e) => setStockForm({ ...stockForm, mode: e.target.value })}
              >
                <option value="SET">Set Opening Stock (Replace)</option>
                <option value="ADD">Add to Opening Stock</option>
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">Opening Stock (MT) *</label>
              <input
                type="number"
                min="0"
                step="0.01"
                className="form-control"
                placeholder="0.00"
                value={stockForm.openingStockMT}
                onChange={(e) => setStockForm({ ...stockForm, openingStockMT: e.target.value })}
                required
              />
            </div>

            <div className="form-group">
              <label className="form-label">Reason / Reference</label>
              <input
                type="text"
                className="form-control"
                placeholder="Opening balance note"
                value={stockForm.reason}
                onChange={(e) => setStockForm({ ...stockForm, reason: e.target.value })}
              />
            </div>
          </div>

          {selectedStock && (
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
              <span>
                Current Opening Stock: <strong>{formatNumber(selectedStock.OpeningStockMT, 2)} MT</strong>
              </span>
              <span>
                Current Closing Stock: <strong>{formatNumber(selectedStock.ClosingStockMT, 2)} MT</strong>
              </span>
            </div>
          )}

          <div className="mt-3" style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="btn btn-primary" disabled={savingStock}>
              <Boxes size={14} /> {savingStock ? 'Saving Opening Stock...' : 'Save Opening Stock'}
            </button>
          </div>
        </form>
      </div>
      )}

      {/* ── Synced Machinery Master Register & Substitute Register ── */}
      {(masterTab === 'assets' || masterTab === 'machinery') && (() => {
        const normalMachines = machines.filter((m) => String(m.MachineType || '').toUpperCase() !== 'SUBSTITUTE');
        const substituteMachines = machines.filter((m) => String(m.MachineType || '').toUpperCase() === 'SUBSTITUTE');
        const machineCols = [
          { key: 'MachineCode', label: 'Machinery No', render: (r) => <strong>{r.MachineCode}</strong> },
          { key: 'MachineName', label: 'Name' },
          { key: 'PurchaseDate', label: 'Bought Date', render: (r) => formatDate(r.PurchaseDate) },
          { key: 'PurchaseCost', label: 'Cost', align: 'right', render: (r) => formatCurrency(r.PurchaseCost) },
          { key: 'NextMaintenanceDueDate', label: 'Maintenance Date', render: (r) => formatDate(r.NextMaintenanceDueDate) },
          { key: 'LastMaintenanceDate', label: 'Last Maintenance', render: (r) => formatDate(r.LastMaintenanceDate) },
          { key: 'CumulativeRepairCost', label: 'Maint. Cost', align: 'right', render: (r) => formatCurrency(r.CumulativeRepairCost) },
          {
            key: 'MaintenanceStatus',
            label: 'Status',
            render: (r) => <StatusBadge status={r.MaintenanceStatus || (r.IsActive ? 'WORKING' : 'INACTIVE')} />,
          },
          {
            key: 'actions',
            label: 'Action',
            render: (r) => (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={deletingMachineId === r.MachineId}
                onClick={() => handleDeleteMachine(r)}
              >
                <Trash2 size={13} /> {deletingMachineId === r.MachineId ? 'Deleting...' : 'Delete'}
              </button>
            ),
          },
        ];
        return (
        <>
      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Machinery Master Register ({normalMachines.length})</span>
          <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Live synced with Equipment Master &amp; Expenses</span>
        </div>
        <DataTable
          loading={loading}
          rows={normalMachines}
          emptyMessage="No normal machinery added yet."
          columns={machineCols}
        />
      </div>

      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Substitute Machinery Register ({substituteMachines.length})</span>
          <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Substitute / Backup Machinery (Date &amp; Cost)</span>
        </div>
        <DataTable
          loading={loading}
          rows={substituteMachines}
          emptyMessage="No substitute machinery added yet."
          columns={machineCols}
        />
      </div>

      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Machinery History ({machineLogs.length})</span>
          <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Maintenance &amp; Status History</span>
        </div>
        <DataTable
          keyField="StatusLogId"
          loading={loading}
          rows={machineLogs}
          emptyMessage="No machinery history recorded yet."
          columns={[
            { key: 'LogDate', label: 'Date', render: (r) => formatDate(r.LogDate || r.CreatedAt) },
            { key: 'MachineCode', label: 'Machinery No', render: (r) => <strong>{r.MachineCode || '-'}</strong> },
            { key: 'MachineName', label: 'Machine' },
            { key: 'InUseCount', label: 'In Use', align: 'right', render: (r) => r.InUseCount ?? 0 },
            { key: 'IssueNotWorkingCount', label: 'Not Working', align: 'right', render: (r) => r.IssueNotWorkingCount ?? 0 },
            { key: 'GivenForRepairCount', label: 'Sent Repair', align: 'right', render: (r) => r.GivenForRepairCount ?? 0 },
            { key: 'RepairCost', label: 'Maint. Cost', align: 'right', render: (r) => formatCurrency(r.RepairCost) },
            { key: 'RepairStatus', label: 'Status', render: (r) => <StatusBadge status={r.RepairStatus || 'COMPLETED'} /> },
            { key: 'Remarks', label: 'Remarks', render: (r) => r.IssueDetails || r.Remarks || '-' },
          ]}
        />
      </div>
        </>
        );
      })()}

      {/* ── Synced Central Stock Register ── */}
      {(masterTab === 'assets' || masterTab === 'opening-stock') && (
      <div className="card">
        <div className="card-header">
          <span className="card-title">Central Stock Register (Opening &amp; Closing Stock)</span>
          <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Live synced with Inventory, Dispatch &amp; MD Dashboard</span>
        </div>
        <DataTable
          loading={loading}
          rows={stockRows}
          emptyMessage="No stock records found."
          columns={[
            { key: 'ProductName', label: 'Product', render: (r) => <strong>{r.ProductName}</strong> },
            { key: 'OpeningStockMT', label: 'Opening Stock (MT)', align: 'right', render: (r) => <strong>{formatNumber(r.OpeningStockMT, 2)}</strong> },
            { key: 'ProductionReceiptsMT', label: 'Production (MT)', align: 'right', render: (r) => formatNumber(r.ProductionReceiptsMT, 2) },
            { key: 'DispatchOutMT', label: 'Dispatched (MT)', align: 'right', render: (r) => formatNumber(r.DispatchOutMT, 2) },
            { key: 'ClosingStockMT', label: 'Closing Stock (MT)', align: 'right', render: (r) => <strong>{formatNumber(r.ClosingStockMT, 2)}</strong> },
            { key: 'UpdatedAt', label: 'Last Updated', render: (r) => formatDateTime(r.UpdatedAt) },
          ]}
        />
      </div>
      )}
        </>
      )}
    </div>
  );
}
