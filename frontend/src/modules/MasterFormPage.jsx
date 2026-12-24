import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Boxes, CalendarClock, ClipboardPlus, RefreshCw, Trash2, Truck, Wrench } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import Modal from '../components/Modal';
import StatusBadge from '../components/StatusBadge';
import AdminUsersSettingsPage from './AdminUsersSettingsPage';
import OtherExpensesPage from './OtherExpensesPage';
import CustomerSupplierMaster from './CustomerSupplierMaster';
import { formatCurrency, formatDate, formatDateTime, formatNumber, todayIso } from '../utils/formatters';

const EMPTY_MACHINE_FORM = () => ({
  machineName: '',
  machineCode: '',
  machineType: 'NORMAL',
  purchaseDate: todayIso(),
  purchaseCost: '',
  totalCount: '1',
  maintenanceIntervalDays: '30',
  location: '',
});

const EMPTY_VEHICLE_FORM = () => ({
  vehicleName: '',
  vehicleNumber: '',
  vehicleType: '',
  purchaseDate: todayIso(),
  purchaseCost: '',
  totalCount: '1',
  location: '',
  remarks: '',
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
  areaLocation: '',
  plotId: '',
  saltpanId: '',
  mode: 'SET',
  openingStockMT: '',
  takenDate: todayIso(),
  reason: 'Master Form opening stock entry',
};

export default function MasterFormPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const isMd = user?.role === 'MD';
  const isSupervisor = user?.role === 'SUPERVISOR';
  const canManageSystemSettings = ['MD', 'MANAGER'].includes(user?.role);
  const [masterTab, setMasterTab] = useState(() => {
    const t = searchParams.get('tab');
    if (user?.role === 'MD' && t === 'users') return 'users';
    if (['MD', 'MANAGER'].includes(user?.role) && t === 'settings') return 'settings';
    if (t === 'machinery') return 'machinery';
    if (t === 'opening-stock') return 'opening-stock';
    if (t === 'alter-name') return 'alter-name';
    if (t === 'other-expenses') return 'other-expenses';
    if (t === 'customers-suppliers') return 'customers-suppliers';
    return 'assets';
  });

  useEffect(() => {
    const t = searchParams.get('tab');
    if (isMd && t === 'users') setMasterTab('users');
    else if (canManageSystemSettings && t === 'settings') setMasterTab('settings');
    else if (t === 'machinery') setMasterTab('machinery');
    else if (t === 'opening-stock') setMasterTab('opening-stock');
    else if (t === 'alter-name') setMasterTab('alter-name');
    else if (t === 'other-expenses') setMasterTab('other-expenses');
    else if (t === 'customers-suppliers') setMasterTab('customers-suppliers');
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

  const [vehicleModalOpen, setVehicleModalOpen] = useState(false);
  const [vehicleForm, setVehicleForm] = useState(EMPTY_VEHICLE_FORM);
  const [savingVehicle, setSavingVehicle] = useState(false);

  const [maintForm, setMaintForm] = useState(EMPTY_MAINTENANCE_FORM);
  const [savingMaint, setSavingMaint] = useState(false);

  const [stockForm, setStockForm] = useState(EMPTY_STOCK_FORM);
  const [savingStock, setSavingStock] = useState(false);
  const [subForm, setSubForm] = useState({ typeName: '', substituteCount: '1', description: '' });
  const [savingSub, setSavingSub] = useState(false);
  const [deletingMachineId, setDeletingMachineId] = useState(null);
  const [panPlotsData, setPanPlotsData] = useState([]);
  const [alterArea, setAlterArea] = useState('');
  const [alterPlotId, setAlterPlotId] = useState('');
  const [alterPanId, setAlterPanId] = useState('');
  const [alterNewName, setAlterNewName] = useState('');
  const [savingAlterName, setSavingAlterName] = useState(false);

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
      const [mRes, nRes, pRes, sRes, lRes, mtRes, panRes] = await Promise.all([
        axiosClient.get('/machines'),
        axiosClient.get('/machines/next-code'),
        isSupervisor ? Promise.resolve({ data: { data: [] } }) : axiosClient.get('/products', { params: { limit: 50 } }),
        isSupervisor ? Promise.resolve({ data: { data: [] } }) : axiosClient.get('/stock', { params: { scope: 'all' } }),
        axiosClient.get('/machine-status-logs', { params: { limit: 50 } }).catch(() => ({ data: { data: [] } })),
        axiosClient.get('/machine-types').catch(() => ({ data: { data: [] } })),
        isSupervisor ? Promise.resolve({ data: { data: [] } }) : axiosClient.get('/location-plots/pan-data?includePans=1').catch(() => ({ data: { data: [] } })),
      ]);

      const machList = mRes.data?.data || [];
      setMachines(machList);
      setMachineLogs(lRes.data?.data || []);
      setMachineTypes(mtRes.data?.data || []);
      setPanPlotsData(panRes.data?.data || []);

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
  }, [isSupervisor, toast]);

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
        maintenanceIntervalDays: Number(machineForm.maintenanceIntervalDays || 30),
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

  const handleSaveVehicle = async (e) => {
    e.preventDefault();
    const vName = vehicleForm.vehicleName.trim();
    const vNo = vehicleForm.vehicleNumber.trim();
    if (!vName) {
      toast.error('Please enter Vehicle Name.');
      return;
    }
    setSavingVehicle(true);
    try {
      const remarkParts = [
        vehicleForm.vehicleType.trim() ? `Type: ${vehicleForm.vehicleType.trim()}` : '',
        vNo ? `Reg No: ${vNo}` : '',
        vehicleForm.remarks.trim(),
      ].filter(Boolean);
      const payload = {
        machineName: vName,
        machineType: 'VEHICLE',
        purchaseDate: vehicleForm.purchaseDate || todayIso(),
        purchaseCost: vehicleForm.purchaseCost !== '' ? Number(vehicleForm.purchaseCost) : 0,
        totalCount: vehicleForm.totalCount !== '' ? Math.max(1, Number(vehicleForm.totalCount)) : 1,
        location: vehicleForm.location.trim() || undefined,
        remarks: remarkParts.join(' | ') || undefined,
      };
      const res = await axiosClient.post('/machines', payload);
      const created = res.data?.data;
      toast.success(`Vehicle ${created?.MachineCode || vName} saved.`);
      setVehicleForm(EMPTY_VEHICLE_FORM());
      setVehicleModalOpen(false);
      await loadMasterData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingVehicle(false);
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
      const selPlot = panPlotsData.find((p) => String(p.PlotId) === String(stockForm.plotId));
      const selPan = (selPlot?.pans || []).find((x) => String(x.SaltpanId) === String(stockForm.saltpanId));
      const scopeParts = [
        stockForm.areaLocation ? `Area: ${stockForm.areaLocation}` : '',
        selPlot?.PlotName ? `Plot: ${selPlot.PlotName}` : '',
        selPan ? `Pan: ${selPan.PanName || selPan.PanNumber}` : '',
      ].filter(Boolean);
      const baseReason = stockForm.reason.trim() || 'Master Form opening stock entry';
      const fullReason = scopeParts.length ? `${scopeParts.join(' | ')} — ${baseReason}` : baseReason;

      const res = await axiosClient.post('/stock/opening', {
        productId: Number(stockForm.productId),
        openingStockMT: qty,
        mode: stockForm.mode,
        takenDate: stockForm.takenDate || todayIso(),
        areaLocation: stockForm.areaLocation || null,
        plotName: selPlot?.PlotName || null,
        saltpanId: stockForm.saltpanId ? Number(stockForm.saltpanId) : null,
        reason: fullReason,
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
      ) : masterTab === 'other-expenses' ? (
        <OtherExpensesPage />
      ) : masterTab === 'customers-suppliers' ? (
        <CustomerSupplierMaster />
      ) : masterTab === 'alter-name' ? (() => {
        const areas = [...new Set(panPlotsData.map((p) => p.LocationCode).filter(Boolean))];
        const areaPlots = panPlotsData.filter((p) => !alterArea || p.LocationCode === alterArea);
        const chosenPlot = areaPlots.find((p) => String(p.PlotId) === String(alterPlotId)) || areaPlots[0] || null;
        const plotPans = chosenPlot?.pans || [];
        return (
          <div className="card mb-4">
            <div className="card-header">
              <span className="card-title">Alter Patthy / Theppam Name</span>
              <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Select Area, Plot &amp; Patthy/Theppam to rename</span>
            </div>
            <div className="card-body">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!alterPanId || !alterNewName.trim() || savingAlterName) return;
                  setSavingAlterName(true);
                  try {
                    await axiosClient.put(`/location-plots/pan-name/${alterPanId}`, { panName: alterNewName.trim() });
                    toast.success('Patthy / Theppam name updated.');
                    setAlterNewName('');
                    await loadMasterData();
                  } catch (err) {
                    toast.error(getErrorMessage(err));
                  } finally {
                    setSavingAlterName(false);
                  }
                }}
              >
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
                  <div className="form-group">
                    <label className="form-label">Area</label>
                    <select className="form-control" value={alterArea} onChange={(e) => { setAlterArea(e.target.value); setAlterPlotId(''); setAlterPanId(''); }}>
                      <option value="">All Areas</option>
                      {areas.map((a) => <option key={a} value={a}>{a}</option>)}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Plot</label>
                    <select className="form-control" value={chosenPlot?.PlotId || ''} onChange={(e) => { setAlterPlotId(e.target.value); setAlterPanId(''); }}>
                      {areaPlots.map((p) => <option key={p.PlotId} value={p.PlotId}>{p.LocationCode} — {p.PlotName}</option>)}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Patthy / Theppam *</label>
                    <select
                      className="form-control"
                      required
                      value={alterPanId}
                      onChange={(e) => {
                        const id = e.target.value;
                        setAlterPanId(id);
                        const found = plotPans.find((x) => String(x.SaltpanId) === String(id));
                        setAlterNewName(found?.PanName || found?.PanNumber || '');
                      }}
                    >
                      <option value="">Select Patthy / Theppam</option>
                      {plotPans.map((pan) => (
                        <option key={pan.SaltpanId} value={pan.SaltpanId}>
                          {pan.PanCategory} — {pan.PanName || pan.PanNumber}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">New Name *</label>
                    <input
                      type="text"
                      className="form-control"
                      required
                      placeholder="Enter new Patthy / Theppam name"
                      value={alterNewName}
                      onChange={(e) => setAlterNewName(e.target.value)}
                    />
                  </div>
                </div>
                <div className="mt-3" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="submit" className="btn btn-primary" disabled={savingAlterName || !alterPanId}>
                    {savingAlterName ? 'Updating...' : 'Update Name'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })() : (
        <>

          {(masterTab === 'assets' || masterTab === 'machinery') && (() => {
            const groupedMap = new Map();
            for (const m of machines) {
              const rawName = String(m.MachineName || 'Unnamed')
                .replace(/\s*\([^)]*\)\s*$/, '')
                .replace(/\s+/g, ' ')
                .trim() || 'Unnamed';
              const key = rawName.toLowerCase();
              const cnt = Number(m.TotalCount || 1);
              if (groupedMap.has(key)) {
                groupedMap.get(key).count += cnt;
              } else {
                groupedMap.set(key, { name: rawName, count: cnt });
              }
            }
            const groupedMachines = Array.from(groupedMap.values());
            const totalMachineCount = groupedMachines.reduce((sum, item) => sum + item.count, 0);
            return (
              <div className="card mb-4" style={{ padding: '12px 16px', background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 6 }}>
                  Total Machinery ({totalMachineCount})
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 12.5 }}>
                  {groupedMachines.length === 0 ? (
                    <span className="text-muted">No machinery added yet.</span>
                  ) : groupedMachines.map((item) => (
                    <span key={item.name} style={{ padding: '4px 10px', background: '#fff', border: '1px solid #cbd5e1', borderRadius: 6 }}>
                      Name: <strong>{item.name}</strong>, Count: <strong>{item.count}</strong>
                    </span>
                  ))}
                </div>
              </div>
            );
          })()}

          {(masterTab === 'assets' || masterTab === 'machinery') && (
            <div className="space-y-4 mb-4">
              {/* ── 1. New Machinery Entry Form ── */}
              <div className="card">
                <div className="card-header">
                  <span className="card-title"><Wrench size={15} /> New Machinery Entry</span>
                  <div className="flex-gap">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => {
                        setVehicleForm(EMPTY_VEHICLE_FORM());
                        setVehicleModalOpen(true);
                      }}
                    >
                      <Truck size={13} /> Add Vehicle
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={fetchNextMachineCode}
                      title="Regenerate next Machinery No"
                    >
                      <RefreshCw size={12} /> Auto No
                    </button>
                  </div>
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
                        <label className="form-label">Maintenance Interval *</label>
                        <select
                          className="form-control"
                          value={machineForm.maintenanceIntervalDays}
                          onChange={(e) => setMachineForm({ ...machineForm, maintenanceIntervalDays: e.target.value })}
                          required
                        >
                          <option value="30">30 Days</option>
                          <option value="90">90 Days</option>
                          <option value="180">6 Months (180 Days)</option>
                        </select>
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

                  {(() => {
                    const areas = [...new Set(panPlotsData.map((p) => p.LocationCode).filter(Boolean))];
                    const areaPlots = panPlotsData.filter((p) => !stockForm.areaLocation || p.LocationCode === stockForm.areaLocation);
                    const chosenPlot = areaPlots.find((p) => String(p.PlotId) === String(stockForm.plotId)) || null;
                    const plotPans = chosenPlot?.pans || [];
                    return (
                      <>
                        <div className="form-group">
                          <label className="form-label">Area</label>
                          <select
                            className="form-control"
                            value={stockForm.areaLocation}
                            onChange={(e) => setStockForm({ ...stockForm, areaLocation: e.target.value, plotId: '', saltpanId: '' })}
                          >
                            <option value="">All / Select Area</option>
                            {areas.map((a) => <option key={a} value={a}>{a}</option>)}
                          </select>
                        </div>
                        <div className="form-group">
                          <label className="form-label">Plot</label>
                          <select
                            className="form-control"
                            value={stockForm.plotId}
                            onChange={(e) => setStockForm({ ...stockForm, plotId: e.target.value, saltpanId: '' })}
                          >
                            <option value="">All / Select Plot</option>
                            {areaPlots.map((p) => <option key={p.PlotId} value={p.PlotId}>{p.LocationCode} — {p.PlotName}</option>)}
                          </select>
                        </div>
                        <div className="form-group">
                          <label className="form-label">Pan No</label>
                          <select
                            className="form-control"
                            value={stockForm.saltpanId}
                            onChange={(e) => setStockForm({ ...stockForm, saltpanId: e.target.value })}
                          >
                            <option value="">All / Select Pan</option>
                            {plotPans.map((pan) => (
                              <option key={pan.SaltpanId} value={pan.SaltpanId}>
                                {pan.PanNumber} ({pan.PanName || pan.PanCategory})
                              </option>
                            ))}
                          </select>
                        </div>
                      </>
                    );
                  })()}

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
                    <label className="form-label">Salt / Gypsum Taken Date *</label>
                    <input
                      type="date"
                      className="form-control"
                      value={stockForm.takenDate}
                      onChange={(e) => setStockForm({ ...stockForm, takenDate: e.target.value })}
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
              ...(!isSupervisor ? [{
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
              }] : []),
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
              </>
            );
          })()}

      {/* ── Synced Central Stock Register (Separate Salt & Gypsum Tables) ── */}
      {(masterTab === 'assets' || masterTab === 'opening-stock') && (() => {
        const saltStockRows = stockRows.filter((r) => String(r.Category || '').toUpperCase() !== 'GYPSUM');
        const gypsumStockRows = stockRows.filter((r) => String(r.Category || '').toUpperCase() === 'GYPSUM');
        const stockCols = [
          { key: 'ProductName', label: 'Product', render: (r) => <strong>{r.ProductName}</strong> },
          { key: 'AreaLocation', label: 'Area', render: (r) => r.AreaLocation || 'All Areas' },
          { key: 'PlotName', label: 'Plot', render: (r) => r.PlotName || 'All Plots' },
          { key: 'PanNumber', label: 'Pan No', render: (r) => r.PanNumber || r.PanName || 'All Pans' },
          { key: 'OpeningStockMT', label: 'Opening Stock (MT)', align: 'right', render: (r) => <strong>{formatNumber(r.OpeningStockMT, 2)}</strong> },
          { key: 'ProductionReceiptsMT', label: 'Production (MT)', align: 'right', render: (r) => formatNumber(r.ProductionReceiptsMT, 2) },
          { key: 'DispatchOutMT', label: 'Dispatched (MT)', align: 'right', render: (r) => formatNumber(r.DispatchOutMT, 2) },
          { key: 'ClosingStockMT', label: 'Closing Stock (MT)', align: 'right', render: (r) => <strong>{formatNumber(r.ClosingStockMT, 2)}</strong> },
          { key: 'TakenDate', label: 'Taken Date', render: (r) => (r.TakenDate ? formatDate(r.TakenDate) : '—') },
          { key: 'NextHarvestDate', label: 'Next Harvesting Date', render: (r) => (r.NextHarvestDate ? <strong>{formatDate(r.NextHarvestDate)}</strong> : '—') },
          { key: 'UpdatedAt', label: 'Last Updated', render: (r) => formatDateTime(r.UpdatedAt) },
        ];
        return (
          <div className="space-y-4">
            <div className="card">
              <div className="card-header">
                <span className="card-title">Salt — Central Stock Register (Opening &amp; Closing Stock)</span>
                <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Area, Plot &amp; Pan-wise Salt Stock</span>
              </div>
              <DataTable
                keyField="ProductId"
                loading={loading}
                rows={saltStockRows}
                emptyMessage="No salt stock records found."
                columns={stockCols}
              />
            </div>

            <div className="card">
              <div className="card-header">
                <span className="card-title">Gypsum — Central Stock Register (Opening &amp; Closing Stock)</span>
                <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Area, Plot &amp; Pan-wise Gypsum Stock</span>
              </div>
              <DataTable
                keyField="ProductId"
                loading={loading}
                rows={gypsumStockRows}
                emptyMessage="No gypsum stock records found."
                columns={stockCols}
              />
            </div>
          </div>
        );
      })()}
        </>
      )}

      <Modal
        isOpen={vehicleModalOpen}
        onClose={() => setVehicleModalOpen(false)}
        title="Vehicle Entry"
        wide
      >
        <form onSubmit={handleSaveVehicle}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
            <div className="form-group">
              <label className="form-label">Vehicle Name *</label>
              <input
                type="text"
                className="form-control"
                placeholder="e.g. Tractor, Tipper Lorry"
                value={vehicleForm.vehicleName}
                onChange={(e) => setVehicleForm({ ...vehicleForm, vehicleName: e.target.value })}
                required
              />
            </div>

            <div className="form-group">
              <label className="form-label">Vehicle No</label>
              <input
                type="text"
                className="form-control"
                placeholder="e.g. TN-69-AB-1234"
                value={vehicleForm.vehicleNumber}
                onChange={(e) => setVehicleForm({ ...vehicleForm, vehicleNumber: e.target.value })}
              />
            </div>

            <div className="form-group">
              <label className="form-label">Vehicle Type</label>
              <input
                type="text"
                className="form-control"
                placeholder="e.g. Transport, Loader, Tractor"
                value={vehicleForm.vehicleType}
                onChange={(e) => setVehicleForm({ ...vehicleForm, vehicleType: e.target.value })}
              />
            </div>

            <div className="form-group">
              <label className="form-label">Bought Date *</label>
              <input
                type="date"
                className="form-control"
                value={vehicleForm.purchaseDate}
                onChange={(e) => setVehicleForm({ ...vehicleForm, purchaseDate: e.target.value })}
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
                value={vehicleForm.purchaseCost}
                onChange={(e) => setVehicleForm({ ...vehicleForm, purchaseCost: e.target.value })}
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
                value={vehicleForm.totalCount}
                onChange={(e) => setVehicleForm({ ...vehicleForm, totalCount: e.target.value })}
              />
            </div>

            <div className="form-group">
              <label className="form-label">Area / Location (Optional)</label>
              <input
                type="text"
                className="form-control"
                placeholder="Area / Site"
                value={vehicleForm.location}
                onChange={(e) => setVehicleForm({ ...vehicleForm, location: e.target.value })}
              />
            </div>

            <div className="form-group" style={{ gridColumn: '1 / -1' }}>
              <label className="form-label">Remarks (Optional)</label>
              <input
                type="text"
                className="form-control"
                placeholder="Insurance / RC / notes"
                value={vehicleForm.remarks}
                onChange={(e) => setVehicleForm({ ...vehicleForm, remarks: e.target.value })}
              />
            </div>
          </div>

          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setVehicleModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={savingVehicle}>
              <Truck size={14} /> {savingVehicle ? 'Saving Vehicle...' : 'Save Vehicle'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
