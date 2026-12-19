import { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import ConfirmDialog from '../components/ConfirmDialog';
import DataTable from '../components/DataTable';
import Modal from '../components/Modal';
import PageHeader from '../components/PageHeader';
import StatusBadge from '../components/StatusBadge';
import { formatDate, formatNumber, todayIso } from '../utils/formatters';

const showValue = (value, digits = 0) => (
  value === null || value === undefined || value === '' ? '—' : formatNumber(value, digits)
);

export default function PlotWiseEntriesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const toastRef = useRef(toast);
  const isSupervisor = user?.role === 'SUPERVISOR';
  const [entryDate] = useState(todayIso());
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [plots, setPlots] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [reminders, setReminders] = useState([]);
  const [breakdowns, setBreakdowns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [entryMode] = useState('PATTHY'); // 'PATTHY' | 'THEPPAM'
  const [form, setForm] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { toastRef.current = toast; }, [toast]);

  useEffect(() => {
    let active = true;
    const alertRequest = axiosClient.get('/location-plots/invalid-alerts');
    const breakdownRequest = axiosClient.get('/machinery/breakdowns').catch(() => ({ data: { data: [] } }));
    const reminderRequest = isSupervisor
      ? axiosClient.get('/dashboard/supervisor').catch(() => ({ data: { data: { alertReminders: [] } } }))
      : axiosClient.get('/notifications?limit=50').catch(() => ({ data: { data: [] } }));
    const dataRequest = isSupervisor
      ? Promise.all([axiosClient.get(`/location-plots?date=${entryDate}`), alertRequest, reminderRequest, breakdownRequest])
      : Promise.all([alertRequest, reminderRequest, breakdownRequest]);

    dataRequest
      .then((responses) => {
        if (!active) return;
        const isApprovalItem = (item) => {
          const t = String(item?.NotificationType || item?.Category || '').toUpperCase();
          const m = String(item?.RelatedModule || '').toUpperCase();
          const title = String(item?.Title || '').toUpperCase();
          return t.includes('APPROVAL') || t === 'APPROVED' || t === 'REJECTED' || m === 'APPROVALS' || title.includes('APPROV') || title.includes('REJECT');
        };
        const isMachineryItem = (item) => {
          const t = String(item?.NotificationType || item?.Category || '').toUpperCase();
          const m = String(item?.RelatedModule || '').toUpperCase();
          const title = String(item?.Title || '').toUpperCase();
          if (m === 'MACHINESMAINTAINED' || title.startsWith('MACHINE MAINTAINED:')) return false;
          return t.includes('MACHINERY') || t.includes('MAINTENANCE') || m.includes('MACHIN') || title.includes('MACHIN') || title.includes('MAINTENANCE');
        };
        const isMaintainedInfo = (item) => {
          const m = String(item?.RelatedModule || '').toUpperCase();
          const title = String(item?.Title || '').toUpperCase();
          return m === 'MACHINESMAINTAINED' || title.startsWith('MACHINE MAINTAINED:');
        };

        const rawBreakdowns = responses[isSupervisor ? 3 : 2]?.data?.data || [];
        const mappedBreakdowns = rawBreakdowns.map((b) => ({
          RowKey: `BD-${b.BreakdownId}`,
          Date: b.BreakdownDate,
          Equipment: b.EquipmentCode || '—',
          Pan: b.PanNumber ? `${b.PanNumber} — ${b.PanName}` : '—',
          Problem: b.ProblemDescription,
          Severity: b.Severity,
          Status: b.Status,
          ReportedBy: b.ReportedByName || '—',
        }));

        if (isSupervisor) {
          setPlots(responses[0].data.data.plots || []);
          setAlerts(responses[1].data.data || []);
          const allSupReminders = (responses[2].data?.data?.alertReminders || []).filter((r) => !isApprovalItem(r));
          setReminders(allSupReminders.filter((r) => !isMachineryItem(r)));
          const machReminders = allSupReminders.filter(isMachineryItem).map((r) => ({
            RowKey: r.Key,
            Date: r.Date,
            Equipment: r.Title || 'Machinery',
            Pan: '—',
            Problem: r.Message,
            Severity: r.Severity || 'WARNING',
            Status: r.Category || 'MAINTENANCE',
            ReportedBy: 'System',
          }));
          setBreakdowns([...machReminders, ...mappedBreakdowns]);
        } else {
          setAlerts(responses[0].data.data || []);
          const notifs = (responses[1].data?.data || []).filter((n) => !isApprovalItem(n));
          const generalNotifs = notifs.filter((n) => !isMachineryItem(n));
          const machNotifs = notifs.filter(isMachineryItem);
          setReminders(generalNotifs.map((n) => ({
            Key: `NTF-${n.NotificationId}`,
            NotificationId: n.NotificationId,
            Category: n.NotificationType || 'Reminder',
            AreaName: n.AreaName || '—',
            PlotName: n.PlotName || '—',
            PanNumber: n.PanName || n.PanNumber || '—',
            SupervisorName: n.SupervisorName || '—',
            Title: n.Title,
            Message: n.Message,
            Severity: n.NotificationType?.includes('CRITICAL') ? 'CRITICAL' : 'INFO',
            Date: n.CreatedAt,
          })));
          const mappedMachNotifs = machNotifs.map((n) => ({
            RowKey: `NTF-${n.NotificationId}`,
            NotificationId: n.NotificationId,
            Date: n.CreatedAt,
            Equipment: n.Title || 'Machinery',
            Pan: '—',
            Problem: n.Message,
            Severity: n.NotificationType?.includes('CRITICAL') ? 'CRITICAL' : 'WARNING',
            Status: n.NotificationType || 'MAINTENANCE',
            ReportedBy: 'System',
          }));
          setBreakdowns([...mappedMachNotifs, ...mappedBreakdowns]);
          setPlots([]);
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

  const handleDeleteAlertItem = async (row, listType) => {
    try {
      if (row.NotificationId) {
        await axiosClient.delete(`/notifications/${row.NotificationId}`);
      }
      if (listType === 'reminders') {
        setReminders((prev) => prev.filter((item) => item.Key !== row.Key));
      } else {
        setBreakdowns((prev) => prev.filter((item) => item.RowKey !== row.RowKey));
      }
      toastRef.current.success('Alert removed');
    } catch (err) {
      toastRef.current.error(getErrorMessage(err));
    }
  };

  const selectedPlot = form ? plots.find((plot) => plot.PlotId === form.plotId) : null;

  return (
    <div>
      <PageHeader
        title="Alerts &amp; Reminder"
        subtitle="View all maintenance reminders, 7-day interval reminders, 15-day Patthy harvest reminders, pan validation alerts, and plot mismatches."
      />

      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Active Alerts &amp; Reminders ({reminders.length + alerts.length})</span>
        </div>
        <DataTable
          keyField="Key"
          loading={loading}
          rows={[
            ...alerts.map((a) => ({
              Key: `ALT-${a.PlotEntryId}`,
              Date: a.EntryDate,
              Category: 'Validation Invalid',
              AreaName: a.LocationCode || '—',
              PlotName: a.PlotName || '—',
              PanNumber: a.PanNumber || '—',
              SupervisorName: a.EnteredByName || '—',
              Title: 'Invalid / Mismatch',
              Message: a.ValidationAlertReason || `Patthy ${showValue(a.PatthyCount)} / ${showValue(a.MasterPatthyCount)}; Theppam ${showValue(a.TheppamCount)} / ${showValue(a.MasterTheppamCount)}`,
              Severity: 'CRITICAL',
            })),
            ...reminders,
          ]}
          columns={[
            { key: 'Date', label: 'Date', render: (r) => (r.Date ? formatDate(r.Date) : '-') },
            { key: 'AreaName', label: 'Area', render: (r) => r.AreaName || '—' },
            { key: 'PlotName', label: 'Plot', render: (r) => r.PlotName || '—' },
            { key: 'PanNumber', label: 'Pan', render: (r) => r.PanNumber || '—' },
            { key: 'SupervisorName', label: 'Supervisor', render: (r) => r.SupervisorName || '—' },
            { key: 'Title', label: 'Alert / Category' },
            { key: 'Message', label: 'What is Invalid / Details' },
            {
              key: 'Severity',
              label: 'Level',
              render: (r) => <StatusBadge status={r.Severity === 'CRITICAL' ? 'BREAKDOWN' : (r.Severity === 'WARNING' ? 'UNDER_MAINTENANCE' : 'ACTIVE')} />,
            },
            {
              key: 'actions',
              label: 'Delete',
              render: (r) => (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  title="Delete alert"
                  onClick={() => handleDeleteAlertItem(r, 'reminders')}
                >
                  <Trash2 size={13} />
                </button>
              ),
            },
          ]}
          emptyMessage="No active alerts or reminders."
        />
      </div>

      <div className="card">
        <div className="card-header"><span className="card-title">Machinery Alert &amp; Remainder ({breakdowns.length})</span></div>
        <DataTable
          keyField="RowKey"
          loading={loading}
          rows={breakdowns}
          emptyMessage="No machinery alerts or breakdowns recorded."
          columns={[
            { key: 'Date', label: 'Date', render: (row) => (row.Date ? formatDate(row.Date) : '—') },
            { key: 'Equipment', label: 'Equipment / Alert' },
            { key: 'Pan', label: 'Pan' },
            { key: 'Problem', label: 'Details' },
            { key: 'Severity', label: 'Severity', render: (row) => <StatusBadge status={row.Severity} /> },
            { key: 'Status', label: 'Status', render: (row) => <StatusBadge status={row.Status} /> },
            { key: 'ReportedBy', label: 'Reported by' },
            {
              key: 'actions',
              label: 'Delete',
              render: (r) => (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  title="Delete machinery alert"
                  onClick={() => handleDeleteAlertItem(r, 'machinery')}
                >
                  <Trash2 size={13} />
                </button>
              ),
            },
          ]}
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
