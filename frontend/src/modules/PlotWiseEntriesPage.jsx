import { useEffect, useRef, useState } from 'react';
import { Edit3, Plus, Trash2 } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import ConfirmDialog from '../components/ConfirmDialog';
import DataTable from '../components/DataTable';
import Modal from '../components/Modal';
import PageHeader from '../components/PageHeader';
import StatusBadge from '../components/StatusBadge';
import { formatDate, formatNumber, todayIso } from '../utils/formatters';

const emptyForm = (entryDate, plot) => {
  const savedToday = Boolean(plot.HasEntryForSelectedDate);
  return {
    plotId: plot.PlotId,
    entryDate,
    patthyCount: savedToday ? String(plot.PatthyCount ?? '') : '',
    theppamCount: savedToday ? String(plot.TheppamCount ?? '') : '',
    panHeightM: savedToday ? String(plot.PanHeightM ?? plot.MasterPanHeightM ?? 100) : String(plot.MasterPanHeightM ?? 100),
    panWidthM: savedToday ? String(plot.PanWidthM ?? plot.MasterPanWidthM ?? 40) : String(plot.MasterPanWidthM ?? 40),
    verticalLineWorkerCount: savedToday ? String(plot.VerticalLineWorkerCount ?? '') : '',
    horizontalLineWorkerCount: savedToday ? String(plot.HorizontalLineWorkerCount ?? '') : '',
    patthyTemperatureC: savedToday ? String(plot.PatthyTemperatureC ?? '') : '',
    theppamTemperatureC: savedToday ? String(plot.TheppamTemperatureC ?? '') : '',
    waterFlowStatus: savedToday && plot.WaterFlowStatus !== null && plot.WaterFlowStatus !== undefined
      ? plot.WaterFlowStatus ? 'FLOWING' : 'NOT_FLOWING'
      : '',
    harvestCompleted: savedToday ? Boolean(plot.HarvestCompleted) : false,
    brineLevelCm: savedToday ? String(plot.BrineLevelCm ?? '') : '',
    brineDensityBe: savedToday ? String(plot.BrineDensityBe ?? '') : '',
    temperatureC: savedToday ? String(plot.TemperatureC ?? '') : '',
    panCondition: savedToday ? plot.PanCondition : 'GOOD',
    saltProductionMT: savedToday ? String(plot.SaltProductionMT ?? 0) : '0',
    gypsumCollectedMT: savedToday ? String(plot.GypsumCollectedMT ?? 0) : '0',
    remarks: savedToday ? plot.EntryRemarks || '' : '',
  };
};

const showValue = (value, digits = 0) => (
  value === null || value === undefined || value === '' ? '—' : formatNumber(value, digits)
);

export default function PlotWiseEntriesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const toastRef = useRef(toast);
  const isSupervisor = user?.role === 'SUPERVISOR';
  const [entryDate, setEntryDate] = useState(todayIso());
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [plots, setPlots] = useState([]);
  const [locations, setLocations] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [entryMode, setEntryMode] = useState('PATTHY'); // 'PATTHY' | 'THEPPAM'
  const [entryTab, setEntryTab] = useState('all'); // 'all' | 'patthy' | 'theppam'
  const [form, setForm] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { toastRef.current = toast; }, [toast]);

  useEffect(() => {
    let active = true;
    const alertRequest = axiosClient.get('/location-plots/invalid-alerts');
    const dataRequest = isSupervisor
      ? Promise.all([axiosClient.get(`/location-plots?date=${entryDate}`), alertRequest])
      : Promise.all([alertRequest]);

    dataRequest
      .then((responses) => {
        if (!active) return;
        if (isSupervisor) {
          setPlots(responses[0].data.data.plots || []);
          setLocations(responses[0].data.data.locations || []);
          setAlerts(responses[1].data.data || []);
        } else {
          setAlerts(responses[0].data.data || []);
          setPlots([]);
          setLocations([]);
        }
      })
      .catch((error) => {
        if (active) toastRef.current.error(getErrorMessage(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [entryDate, isSupervisor, refreshVersion]);

  const refreshData = () => {
    setLoading(true);
    setRefreshVersion((version) => version + 1);
  };

  const openEntry = (plot, mode = 'PATTHY') => {
    setEntryMode(mode);
    setForm(emptyForm(entryDate, plot));
    setFormOpen(true);
  };

  const saveEntry = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        patthyCount: form.patthyCount === '' ? null : Number(form.patthyCount),
        theppamCount: form.theppamCount === '' ? null : Number(form.theppamCount),
        panHeightM: form.panHeightM === '' ? null : Number(form.panHeightM),
        panWidthM: form.panWidthM === '' ? null : Number(form.panWidthM),
        verticalLineWorkerCount: form.verticalLineWorkerCount === '' ? null : Number(form.verticalLineWorkerCount),
        horizontalLineWorkerCount: form.horizontalLineWorkerCount === '' ? null : Number(form.horizontalLineWorkerCount),
        patthyTemperatureC: form.patthyTemperatureC === '' ? null : Number(form.patthyTemperatureC),
        theppamTemperatureC: form.theppamTemperatureC === '' ? null : Number(form.theppamTemperatureC),
        waterFlowStatus: form.waterFlowStatus,
        harvestCompleted: form.harvestCompleted,
        brineLevelCm: Number(form.brineLevelCm),
        brineDensityBe: Number(form.brineDensityBe),
        temperatureC: form.temperatureC === '' ? null : Number(form.temperatureC),
        saltProductionMT: Number(form.saltProductionMT || 0),
        gypsumCollectedMT: Number(form.gypsumCollectedMT || 0),
      };
      const response = await axiosClient.post('/location-plots/entries', payload);
      if (response.data.alertTriggered) {
        toast.error(`Saved with alert: ${response.data.alertMessage}`);
      } else {
        toast.success('Plot entry saved');
      }
      setFormOpen(false);
      setForm(null);
      refreshData();
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const deleteEntry = async () => {
    if (!deleteTarget?.PlotEntryId) return;
    setSaving(true);
    try {
      await axiosClient.delete(`/location-plots/entries/${deleteTarget.PlotEntryId}`);
      toast.success('Plot entry removed from the daily view');
      setDeleteTarget(null);
      refreshData();
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const entryColumns = [
    { key: 'LocationCode', label: 'Location' },
    { key: 'PlotName', label: 'Plot' },
    {
      key: 'PatthyCount',
      label: 'Patthy / expected',
      render: (row) => `${showValue(row.PatthyCount)} / ${showValue(row.MasterPatthyCount)}`,
    },
    {
      key: 'TheppamCount',
      label: 'Theppam / expected',
      render: (row) => `${showValue(row.TheppamCount)} / ${showValue(row.MasterTheppamCount)}${row.TheppamHasStar ? '*' : ''}`,
    },
    { key: 'PanHeightM', label: 'Height (m)', render: (row) => showValue(row.PanHeightM, 2) },
    { key: 'PanWidthM', label: 'Width (m)', render: (row) => showValue(row.PanWidthM, 2) },
    { key: 'VerticalLineWorkerCount', label: 'Vertical workers', render: (row) => showValue(row.VerticalLineWorkerCount) },
    { key: 'HorizontalLineWorkerCount', label: 'Horizontal workers', render: (row) => showValue(row.HorizontalLineWorkerCount) },
    { key: 'PatthyTemperatureC', label: 'Patthy temp (°C)', render: (row) => showValue(row.PatthyTemperatureC, 1) },
    { key: 'TheppamTemperatureC', label: 'Theppam temp (°C)', render: (row) => showValue(row.TheppamTemperatureC, 1) },
    { key: 'BrineDensityBe', label: 'Density (°Bé)', render: (row) => row.HasEntryForSelectedDate ? showValue(row.BrineDensityBe, 2) : '—' },
    { key: 'BrineLevelCm', label: 'Brine (cm)', render: (row) => row.HasEntryForSelectedDate ? showValue(row.BrineLevelCm, 2) : '—' },
    { key: 'WaterFlowStatus', label: 'Water flow', render: (row) => row.WaterFlowStatus === null || row.WaterFlowStatus === undefined ? '—' : row.WaterFlowStatus ? 'Flowing' : 'Not flowing' },
    {
      key: 'entryStatus',
      label: 'Entry status',
      render: (row) => row.HasEntryForSelectedDate
        ? <StatusBadge status={row.IsInvalidData ? 'HIGH' : 'ACTIVE'} />
        : <span className="text-muted">Not entered</span>,
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (row) => (
        <div className="flex-gap">
          {(entryTab === 'all' || entryTab === 'patthy') && (
            <button type="button" className="btn btn-outline btn-sm" onClick={() => openEntry(row, 'PATTHY')}>
              {row.HasEntryForSelectedDate ? <Edit3 size={13} /> : <Plus size={13} />}
              {row.HasEntryForSelectedDate ? 'Edit Patthy' : 'Patthy Entry'}
            </button>
          )}
          {(entryTab === 'all' || entryTab === 'theppam') && row.HasTheppamData && (
            <button type="button" className="btn btn-teal btn-sm" onClick={() => openEntry(row, 'THEPPAM')}>
              {row.HasEntryForSelectedDate ? <Edit3 size={13} /> : <Plus size={13} />}
              {row.HasEntryForSelectedDate ? 'Edit Theppam' : 'Theppam Entry'}
            </button>
          )}
          {row.HasEntryForSelectedDate && row.PlotEntryId && (
            <button type="button" className="btn btn-danger btn-sm" onClick={() => setDeleteTarget(row)}>
              <Trash2 size={13} /> Delete
            </button>
          )}
        </div>
      ),
    },
  ];

  const alertColumns = [
    { key: 'EntryDate', label: 'Date', render: (row) => formatDate(row.EntryDate) },
    { key: 'LocationCode', label: 'Location' },
    { key: 'PlotName', label: 'Plot' },
    {
      key: 'counts',
      label: 'Confirmed / expected counts',
      render: (row) => `Patthy ${showValue(row.PatthyCount)} / ${showValue(row.MasterPatthyCount)}; Theppam ${showValue(row.TheppamCount)} / ${showValue(row.MasterTheppamCount)}`,
    },
    { key: 'ValidationAlertReason', label: 'Alert details' },
    { key: 'EnteredByName', label: 'Entered by' },
  ];

  const selectedPlot = form ? plots.find((plot) => plot.PlotId === form.plotId) : null;

  return (
    <div>
      <PageHeader
        title={isSupervisor ? 'Plot-wise Daily Counts & Entries' : 'Plot-wise Count Alerts'}
        subtitle={isSupervisor
          ? 'Confirm source Patthy/Theppam counts and record daily plot measurements and line-work staffing.'
          : 'View count mismatches and invalid plot entries reported by Supervisors.'}
        actions={isSupervisor && (
          <div className="form-group">
            <label className="form-label" htmlFor="plot-entry-date">Entry date</label>
            <input id="plot-entry-date" type="date" className="form-control" value={entryDate} onChange={(event) => { setLoading(true); setEntryDate(event.target.value); }} />
          </div>
        )}
      />

      {isSupervisor && locations.length > 0 && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Plot totals for {entryDate}</span></div>
          <div className="table-wrap">
            <table className="erp-table">
              <thead><tr><th>Location</th><th>Plots</th><th>Patthy</th><th>Theppam</th><th>Alerts</th></tr></thead>
              <tbody>
                {locations.map((location) => (
                  <tr key={location.LocationCode}>
                    <td>{location.LocationCode}</td>
                    <td>{location.PlotCount}</td>
                    <td>{formatNumber(location.TotalPatthy, 0)}</td>
                    <td>{formatNumber(location.TotalTheppam, 0)}</td>
                    <td>{location.InvalidCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {isSupervisor && (
        <div className="card mb-4">
          <div className="card-header">
            <span className="card-title">All Location Plots — Separate Patthy &amp; Theppam Entry</span>
            <div className="tab-bar" style={{ marginBottom: 0 }}>
              <button type="button" className={`tab-btn ${entryTab === 'all' ? 'active' : ''}`} onClick={() => setEntryTab('all')}>All Plots</button>
              <button type="button" className={`tab-btn ${entryTab === 'patthy' ? 'active' : ''}`} onClick={() => setEntryTab('patthy')}>Patthy Entry</button>
              <button type="button" className={`tab-btn ${entryTab === 'theppam' ? 'active' : ''}`} onClick={() => setEntryTab('theppam')}>Theppam Entry</button>
            </div>
          </div>
          <DataTable
            keyField="PlotId"
            loading={loading}
            rows={entryTab === 'theppam' ? plots.filter((p) => p.HasTheppamData) : plots}
            columns={
              entryTab === 'patthy'
                ? [
                    { key: 'LocationCode', label: 'Location' },
                    { key: 'PlotName', label: 'Plot' },
                    { key: 'PatthyCount', label: 'Patthy Count', align: 'right', render: (r) => showValue(r.PatthyCount) },
                    { key: 'PatthyTemperatureC', label: 'Patthy Temp (°C)', align: 'right', render: (r) => showValue(r.PatthyTemperatureC, 1) },
                    { key: 'VerticalLineWorkerCount', label: 'Vert. Workers', align: 'right', render: (r) => showValue(r.VerticalLineWorkerCount) },
                    { key: 'HorizontalLineWorkerCount', label: 'Horiz. Workers', align: 'right', render: (r) => showValue(r.HorizontalLineWorkerCount) },
                    { key: 'SaltProductionMT', label: 'Salt (MT)', align: 'right', render: (r) => showValue(r.SaltProductionMT, 2) },
                    entryColumns[entryColumns.length - 2],
                    entryColumns[entryColumns.length - 1],
                  ]
                : entryTab === 'theppam'
                  ? [
                      { key: 'LocationCode', label: 'Location' },
                      { key: 'PlotName', label: 'Plot' },
                      { key: 'TheppamCount', label: 'Theppam Count', align: 'right', render: (r) => `${showValue(r.TheppamCount)}${r.TheppamHasStar ? '*' : ''}` },
                      { key: 'TheppamTemperatureC', label: 'Theppam Temp (°C)', align: 'right', render: (r) => showValue(r.TheppamTemperatureC, 1) },
                      { key: 'BrineLevelCm', label: 'Brine (cm)', align: 'right', render: (r) => showValue(r.BrineLevelCm, 1) },
                      { key: 'BrineDensityBe', label: 'Density (°Bé)', align: 'right', render: (r) => showValue(r.BrineDensityBe, 1) },
                      { key: 'GypsumCollectedMT', label: 'Gypsum (MT)', align: 'right', render: (r) => showValue(r.GypsumCollectedMT, 2) },
                      entryColumns[entryColumns.length - 2],
                      entryColumns[entryColumns.length - 1],
                    ]
                  : entryColumns
            }
            emptyMessage="No active plots found."
          />
          <div className="card-body text-muted" style={{ fontSize: 12 }}>
            * An asterisk marks a Theppam value flagged in the source data. Missing source counts remain blank.
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-header"><span className="card-title">Alerts for Supervisor, Manager &amp; MD</span></div>
        <DataTable
          keyField="PlotEntryId"
          loading={loading}
          rows={alerts}
          columns={alertColumns}
          emptyMessage="No plot count or validation alerts."
        />
      </div>

      {isSupervisor && form && (
        <Modal
          isOpen={formOpen}
          onClose={() => { if (!saving) { setFormOpen(false); setForm(null); } }}
          title={`${entryMode === 'THEPPAM' ? 'Theppam Entry' : 'Patthy Entry'} — ${selectedPlot?.LocationCode} / ${selectedPlot?.PlotName}`}
          footer={null}
        >
          <form onSubmit={saveEntry}>
            <div className="form-grid">
              <div className="form-group">
                <label className="form-label" htmlFor="plot-entry-form-date">Date *</label>
                <input id="plot-entry-form-date" type="date" className="form-control" required value={form.entryDate} readOnly />
              </div>
              {entryMode === 'PATTHY' && (
                <div className="form-group">
                  <label className="form-label">Patthy count (expected {plots.find((plot) => plot.PlotId === form.plotId)?.MasterPatthyCount})</label>
                  <input type="number" min="0" max="500" step="1" className="form-control" value={form.patthyCount} onChange={(event) => setForm({ ...form, patthyCount: event.target.value })} />
                </div>
              )}
              {entryMode === 'THEPPAM' && (
                <div className="form-group">
                  <label className="form-label">Theppam count (expected {showValue(plots.find((plot) => plot.PlotId === form.plotId)?.MasterTheppamCount)})</label>
                  <input type="number" min="0" max="500" step="1" className="form-control" value={form.theppamCount} onChange={(event) => setForm({ ...form, theppamCount: event.target.value })} />
                </div>
              )}
              <div className="form-group">
                <label className="form-label">Pan height (m) *</label>
                <input type="number" min="0.01" max="500" step="0.01" required className="form-control" value={form.panHeightM} onChange={(event) => setForm({ ...form, panHeightM: event.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Pan width (m) *</label>
                <input type="number" min="0.01" max="500" step="0.01" required className="form-control" value={form.panWidthM} onChange={(event) => setForm({ ...form, panWidthM: event.target.value })} />
              </div>
              {entryMode === 'PATTHY' && (
                <>
                  <div className="form-group">
                    <label className="form-label">Vertical line workers</label>
                    <input type="number" min="0" step="1" className="form-control" value={form.verticalLineWorkerCount} onChange={(event) => setForm({ ...form, verticalLineWorkerCount: event.target.value })} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Horizontal line workers</label>
                    <input type="number" min="0" step="1" className="form-control" value={form.horizontalLineWorkerCount} onChange={(event) => setForm({ ...form, horizontalLineWorkerCount: event.target.value })} />
                  </div>
                </>
              )}
              {entryMode === 'PATTHY' && (
                <div className="form-group">
                  <label className="form-label">Patthy temperature (°C) — valid 24–26 *</label>
                  <input type="number" min="0" max="60" step="0.1" required className="form-control" value={form.patthyTemperatureC} onChange={(event) => setForm({ ...form, patthyTemperatureC: event.target.value })} />
                </div>
              )}
              {entryMode === 'THEPPAM' && (
                <div className="form-group">
                  <label className="form-label">Theppam temperature (°C) — valid 7–24 *</label>
                  <input type="number" min="0" max="60" step="0.1" required className="form-control" value={form.theppamTemperatureC} onChange={(event) => setForm({ ...form, theppamTemperatureC: event.target.value })} />
                </div>
              )}
              <div className="form-group">
                <label className="form-label">Water flow status *</label>
                <select required className="form-control" value={form.waterFlowStatus} onChange={(event) => setForm({ ...form, waterFlowStatus: event.target.value })}>
                  <option value="">Select flow status</option>
                  <option value="FLOWING">Flowing</option>
                  <option value="NOT_FLOWING">Not flowing</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Brine level (cm) *</label>
                <input type="number" min="0" step="0.01" required className="form-control" value={form.brineLevelCm} onChange={(event) => setForm({ ...form, brineLevelCm: event.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Brine density (°Bé) *</label>
                <input type="number" min="0" step="0.01" required className="form-control" value={form.brineDensityBe} onChange={(event) => setForm({ ...form, brineDensityBe: event.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Water temperature (°C) *</label>
                <input type="number" min="0" max="60" step="0.1" required className="form-control" value={form.temperatureC} onChange={(event) => setForm({ ...form, temperatureC: event.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Pan condition</label>
                <select className="form-control" value={form.panCondition} onChange={(event) => setForm({ ...form, panCondition: event.target.value })}>
                  <option value="GOOD">Good</option>
                  <option value="POOR">Poor</option>
                  <option value="DAMAGED">Damaged</option>
                  <option value="CONTAMINATED">Contaminated</option>
                  <option value="LEAKAGE">Leakage</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Salt production (MT)</label>
                <input type="number" min="0" step="0.001" className="form-control" value={form.saltProductionMT} onChange={(event) => setForm({ ...form, saltProductionMT: event.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Gypsum collected (MT)</label>
                <input type="number" min="0" step="0.001" className="form-control" value={form.gypsumCollectedMT} onChange={(event) => setForm({ ...form, gypsumCollectedMT: event.target.value })} />
              </div>
              <div className="form-group">
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 22 }}>
                  <input type="checkbox" checked={form.harvestCompleted} onChange={(event) => setForm({ ...form, harvestCompleted: event.target.checked })} />
                  <span>Harvest completed for this pan</span>
                </label>
              </div>
              <div className="form-group full">
                <label className="form-label">Remarks</label>
                <textarea rows={2} className="form-control" value={form.remarks} onChange={(event) => setForm({ ...form, remarks: event.target.value })} />
              </div>
            </div>
            <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" disabled={saving} onClick={() => { setFormOpen(false); setForm(null); }}>Cancel</button>
              <button type="submit" className="btn btn-teal" disabled={saving}>{saving ? 'Saving...' : 'Save Entry'}</button>
            </div>
          </form>
        </Modal>
      )}

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => { if (!saving) setDeleteTarget(null); }}
        onConfirm={deleteEntry}
        title="Delete plot entry?"
        message="This hides the daily entry from active views but preserves its audit history."
        confirmLabel="Delete entry"
        confirmVariant="btn-danger"
        loading={saving}
      />
    </div>
  );
}
