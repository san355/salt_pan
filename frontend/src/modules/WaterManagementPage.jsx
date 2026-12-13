import { useCallback, useEffect, useState } from 'react';
import { ArrowRightLeft, Droplets, Plus } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import KpiCard from '../components/KpiCard';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatDate, formatDateTime, formatNumber, monthStartIso, todayIso } from '../utils/formatters';
import { formatPanLabel } from '../utils/panDisplay';

export default function WaterManagementPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const canWrite = user?.role === 'SUPERVISOR';
  const [tab, setTab] = useState('balances');
  const [balances, setBalances] = useState({
    reservoirs: [],
    saltpans: [],
    waterSuppliedSummary: { dailyKL: 0, weeklyKL: 0, monthlyKL: 0, yearlyKL: 0 },
    panSuppliedReport: [],
  });
  const [transfers, setTransfers] = useState([]);
  const [entries, setEntries] = useState([]);
  const [saltpans, setSaltpans] = useState([]);
  const [reservoirs, setReservoirs] = useState([]);
  const [loading, setLoading] = useState(true);

  const [transferModal, setTransferModal] = useState(false);
  const [intakeModal, setIntakeModal] = useState(false);
  const [tfForm, setTfForm] = useState({
    sourceType: 'RESERVOIR',
    sourceReservoirId: '',
    sourceSaltpanId: '',
    destinationSaltpanId: '',
    transferQuantityKL: '',
    lossKL: '0',
    waterLevelAfterCm: '',
    remarks: '',
  });
  const [inForm, setInForm] = useState({
    entryDate: todayIso(),
    targetType: 'RESERVOIR',
    reservoirId: '',
    saltpanId: '',
    intakeKL: '0',
    outflowKL: '0',
    lossKL: '0',
    waterLevelCm: '0',
    remarks: '',
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [bRes, tRes, eRes, pRes, rRes] = await Promise.all([
        axiosClient.get(`/water-balances?startDate=${monthStartIso()}&endDate=${todayIso()}`),
        axiosClient.get('/water-transfers?limit=30'),
        axiosClient.get('/water-entries?limit=30'),
        axiosClient.get('/saltpans?limit=100'),
        axiosClient.get('/reservoirs?limit=50'),
      ]);
      setBalances(bRes.data.data);
      setTransfers(tRes.data.data || []);
      setEntries(eRes.data.data || []);
      setSaltpans(pRes.data.data || []);
      setReservoirs(rRes.data.data || []);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { loadAll(); }, [loadAll]);

  const handleTransferSubmit = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post('/water-transfers', {
        sourceType: tfForm.sourceType,
        sourceReservoirId: tfForm.sourceType === 'RESERVOIR' ? Number(tfForm.sourceReservoirId) : null,
        sourceSaltpanId: tfForm.sourceType === 'SALTPAN' ? Number(tfForm.sourceSaltpanId) : null,
        destinationSaltpanId: Number(tfForm.destinationSaltpanId),
        transferQuantityKL: Number(tfForm.transferQuantityKL),
        lossKL: Number(tfForm.lossKL || 0),
        waterLevelAfterCm: tfForm.waterLevelAfterCm ? Number(tfForm.waterLevelAfterCm) : null,
        remarks: tfForm.remarks,
      });
      toast.success('Water transfer recorded atomically');
      setTransferModal(false);
      loadAll();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleIntakeSubmit = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post('/water-entries', {
        entryDate: inForm.entryDate,
        reservoirId: inForm.targetType === 'RESERVOIR' ? Number(inForm.reservoirId) : null,
        saltpanId: inForm.targetType === 'SALTPAN' ? Number(inForm.saltpanId) : null,
        intakeKL: Number(inForm.intakeKL || 0),
        outflowKL: Number(inForm.outflowKL || 0),
        lossKL: Number(inForm.lossKL || 0),
        waterLevelCm: Number(inForm.waterLevelCm || 0),
        remarks: inForm.remarks,
      });
      toast.success('Water intake/balance entry recorded');
      setIntakeModal(false);
      loadAll();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <div>
      <PageHeader
        title={canWrite ? 'Water Levels & Transfers — Entry' : 'Water Levels — Review'}
        subtitle={canWrite
          ? 'Record water intake and pan-to-pan transfers for assigned pans.'
          : 'Read-only water levels, transfers, and balances.'}
        actions={canWrite && (
          <>
            <button type="button" className="btn btn-outline" onClick={() => setIntakeModal(true)}>
              <Plus size={15} /> Record Intake / Reading
            </button>
            <button type="button" className="btn btn-teal" onClick={() => setTransferModal(true)}>
              <ArrowRightLeft size={15} /> Water Transfer
            </button>
          </>
        )}
      />

      <div className="mb-4">
        <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8, color: 'var(--color-text)' }}>
          Total Water Supplied Report (Auto-Calculated from Supervisor Daily Reports)
        </div>
        <div className="kpi-grid">
          <KpiCard
            label="Daily Water Supplied (Today)"
            value={`${formatNumber(balances.waterSuppliedSummary?.dailyKL, 2)} KL`}
            icon={Droplets}
            variant="teal"
          />
          <KpiCard
            label="Weekly Water Supplied (7 Days)"
            value={`${formatNumber(balances.waterSuppliedSummary?.weeklyKL, 2)} KL`}
            icon={Droplets}
            variant="navy"
          />
          <KpiCard
            label="Monthly Water Supplied"
            value={`${formatNumber(balances.waterSuppliedSummary?.monthlyKL, 2)} KL`}
            icon={Droplets}
            variant="teal"
          />
          <KpiCard
            label="Yearly Water Supplied"
            value={`${formatNumber(balances.waterSuppliedSummary?.yearlyKL, 2)} KL`}
            icon={Droplets}
            variant="navy"
          />
        </div>
      </div>

      <div className="tab-bar">
        <button type="button" className={`tab-btn ${tab === 'balances' ? 'active' : ''}`} onClick={() => setTab('balances')}>Water Balances</button>
        <button type="button" className={`tab-btn ${tab === 'supplied' ? 'active' : ''}`} onClick={() => setTab('supplied')}>Water Supplied (D / W / M / Y)</button>
        <button type="button" className={`tab-btn ${tab === 'transfers' ? 'active' : ''}`} onClick={() => setTab('transfers')}>Transfer History</button>
        <button type="button" className={`tab-btn ${tab === 'entries' ? 'active' : ''}`} onClick={() => setTab('entries')}>Intake & Daily Entries</button>
      </div>

      {tab === 'supplied' && (
        <div className="card">
          <div className="card-header">
            <span className="card-title">
              <Droplets size={16} /> Pan-wise Total Water Supplied — Daily, Weekly, Monthly &amp; Yearly
            </span>
          </div>
          <DataTable
            keyField="SaltpanId"
            loading={loading}
            rows={balances.panSuppliedReport || []}
            emptyMessage="No supervisor water supply entries recorded yet."
            columns={[
              { key: 'Location', label: 'Area' },
              { key: 'PanNumber', label: 'Pan Code' },
              { key: 'PanName', label: 'Saltpan Name' },
              { key: 'DailyKL', label: 'Daily (KL)', align: 'right', render: (r) => formatNumber(r.DailyKL, 2) },
              { key: 'WeeklyKL', label: 'Weekly (KL)', align: 'right', render: (r) => formatNumber(r.WeeklyKL, 2) },
              { key: 'MonthlyKL', label: 'Monthly (KL)', align: 'right', render: (r) => formatNumber(r.MonthlyKL, 2) },
              { key: 'YearlyKL', label: 'Yearly (KL)', align: 'right', render: (r) => <strong>{formatNumber(r.YearlyKL, 2)}</strong> },
            ]}
          />
        </div>
      )}

      {tab === 'balances' && (
        <>
          <div className="card mb-4">
            <div className="card-header"><span className="card-title"><Droplets size={16} /> Reservoir Balances</span></div>
            <DataTable
              keyField="ReservoirId"
              loading={loading}
              rows={balances.reservoirs}
              columns={[
                { key: 'ReservoirCode', label: 'Code' },
                { key: 'ReservoirName', label: 'Reservoir Name' },
                { key: 'CapacityKL', label: 'Capacity (KL)', align: 'right', render: (r) => formatNumber(r.CapacityKL, 2) },
                { key: 'CurrentWaterLevelCm', label: 'Level (cm)', align: 'right', render: (r) => formatNumber(r.CurrentWaterLevelCm, 1) },
                { key: 'PeriodIntakeKL', label: 'Period Intake (KL)', align: 'right', render: (r) => formatNumber(r.PeriodIntakeKL, 2) },
                { key: 'PeriodOutflowToPansKL', label: 'Transferred to Pans (KL)', align: 'right', render: (r) => formatNumber(r.PeriodOutflowToPansKL, 2) },
                { key: 'PeriodLossKL', label: 'Losses (KL)', align: 'right', render: (r) => formatNumber(r.PeriodLossKL, 2) },
                { key: 'CurrentVolumeKL', label: 'Live Volume (KL)', align: 'right', render: (r) => <strong>{formatNumber(r.CurrentVolumeKL, 2)}</strong> },
              ]}
            />
          </div>

          <div className="card">
            <div className="card-header"><span className="card-title">Pan-wise Water Utilization & Balance</span></div>
            <DataTable
              keyField="SaltpanId"
              loading={loading}
              rows={balances.saltpans}
              columns={[
                { key: 'PanNumber', label: 'Pan Code' },
                { key: 'PanName', label: 'Saltpan Name' },
                { key: 'CurrentWaterLevelCm', label: 'Level (cm)', align: 'right', render: (r) => formatNumber(r.CurrentWaterLevelCm, 1) },
                { key: 'OpeningBalanceKL', label: 'Opening (KL)', align: 'right', render: (r) => formatNumber(r.OpeningBalanceKL, 2) },
                { key: 'TotalReceivedKL', label: 'Received (KL)', align: 'right', render: (r) => formatNumber(r.TotalReceivedKL, 2) },
                { key: 'TotalTransferredOutKL', label: 'Outflow (KL)', align: 'right', render: (r) => formatNumber(r.TotalTransferredOutKL, 2) },
                { key: 'TotalLossKL', label: 'Loss (KL)', align: 'right', render: (r) => formatNumber(r.TotalLossKL, 2) },
                { key: 'CurrentWaterVolKL', label: 'Current Vol (KL)', align: 'right', render: (r) => <strong>{formatNumber(r.CurrentWaterVolKL, 2)}</strong> },
              ]}
            />
          </div>
        </>
      )}

      {tab === 'transfers' && (
        <div className="card">
          <DataTable
            keyField="TransferId"
            loading={loading}
            rows={transfers}
            columns={[
              { key: 'TransferDateTime', label: 'Date & Time', render: (r) => formatDateTime(r.TransferDateTime) },
              { key: 'SourceType', label: 'Source Type' },
              { key: 'source', label: 'From', render: (r) => r.SourceReservoirName || `${r.SourcePanNumber} (${r.SourcePanName})` },
              { key: 'dest', label: 'Destination Pan', render: (r) => `${r.DestinationPanNumber} — ${r.DestinationPanName}` },
              { key: 'TransferQuantityKL', label: 'Quantity (KL)', align: 'right', render: (r) => formatNumber(r.TransferQuantityKL, 2) },
              { key: 'LossKL', label: 'Loss (KL)', align: 'right', render: (r) => formatNumber(r.LossKL, 2) },
              { key: 'RecordedByName', label: 'Recorded By' },
              { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
            ]}
          />
        </div>
      )}

      {tab === 'entries' && (
        <div className="card">
          <DataTable
            keyField="WaterEntryId"
            loading={loading}
            rows={entries}
            columns={[
              { key: 'EntryDate', label: 'Date', render: (r) => formatDate(r.EntryDate) },
              { key: 'target', label: 'Reservoir / Pan', render: (r) => r.ReservoirName || `${r.PanNumber} (${r.PanName})` },
              { key: 'OpeningBalanceKL', label: 'Opening (KL)', align: 'right', render: (r) => formatNumber(r.OpeningBalanceKL, 2) },
              { key: 'IntakeKL', label: 'Intake (KL)', align: 'right', render: (r) => formatNumber(r.IntakeKL, 2) },
              { key: 'OutflowKL', label: 'Outflow (KL)', align: 'right', render: (r) => formatNumber(r.OutflowKL, 2) },
              { key: 'LossKL', label: 'Loss (KL)', align: 'right', render: (r) => formatNumber(r.LossKL, 2) },
              { key: 'ClosingBalanceKL', label: 'Closing (KL)', align: 'right', render: (r) => <strong>{formatNumber(r.ClosingBalanceKL, 2)}</strong> },
              { key: 'WaterLevelCm', label: 'Level (cm)', align: 'right', render: (r) => formatNumber(r.WaterLevelCm, 1) },
            ]}
          />
        </div>
      )}

      {canWrite && <Modal isOpen={transferModal} onClose={() => setTransferModal(false)} title="Record Water Transfer">
        <form onSubmit={handleTransferSubmit}>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Source Type</label>
              <select className="form-control" value={tfForm.sourceType} onChange={(e) => setTfForm({ ...tfForm, sourceType: e.target.value })}>
                <option value="RESERVOIR">Reservoir → Saltpan</option>
                <option value="SALTPAN">Saltpan → Saltpan</option>
              </select>
            </div>
            {tfForm.sourceType === 'RESERVOIR' ? (
              <div className="form-group">
                <label className="form-label">Source Reservoir *</label>
                <select className="form-control" required value={tfForm.sourceReservoirId} onChange={(e) => setTfForm({ ...tfForm, sourceReservoirId: e.target.value })}>
                  <option value="">Select Reservoir</option>
                  {reservoirs.map((r) => <option key={r.ReservoirId} value={r.ReservoirId}>{r.ReservoirName} ({formatNumber(r.CurrentVolumeKL, 0)} KL)</option>)}
                </select>
              </div>
            ) : (
              <div className="form-group">
                <label className="form-label">Source Saltpan *</label>
                <select className="form-control" required value={tfForm.sourceSaltpanId} onChange={(e) => setTfForm({ ...tfForm, sourceSaltpanId: e.target.value })}>
                  <option value="">Select Source Pan</option>
                  {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)} ({formatNumber(p.CurrentWaterVolKL, 0)} KL)</option>)}
                </select>
              </div>
            )}
            <div className="form-group">
              <label className="form-label">Destination Saltpan *</label>
              <select className="form-control" required value={tfForm.destinationSaltpanId} onChange={(e) => setTfForm({ ...tfForm, destinationSaltpanId: e.target.value })}>
                <option value="">Select Destination Pan</option>
                {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Transfer Quantity (KL) *</label>
              <input type="number" step="0.01" min="0.01" className="form-control" required value={tfForm.transferQuantityKL} onChange={(e) => setTfForm({ ...tfForm, transferQuantityKL: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Transfer Loss (KL)</label>
              <input type="number" step="0.01" min="0" className="form-control" value={tfForm.lossKL} onChange={(e) => setTfForm({ ...tfForm, lossKL: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Destination Level After (cm)</label>
              <input type="number" step="0.1" min="0" className="form-control" value={tfForm.waterLevelAfterCm} onChange={(e) => setTfForm({ ...tfForm, waterLevelAfterCm: e.target.value })} />
            </div>
            <div className="form-group full">
              <label className="form-label">Remarks</label>
              <input className="form-control" value={tfForm.remarks} onChange={(e) => setTfForm({ ...tfForm, remarks: e.target.value })} />
            </div>
          </div>
          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setTransferModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-teal">Execute Transfer</button>
          </div>
        </form>
      </Modal>}

      {canWrite && <Modal isOpen={intakeModal} onClose={() => setIntakeModal(false)} title="Record Water Intake / Balance Entry">
        <form onSubmit={handleIntakeSubmit}>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Date *</label>
              <input type="date" className="form-control" required value={inForm.entryDate} onChange={(e) => setInForm({ ...inForm, entryDate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Location Type</label>
              <select className="form-control" value={inForm.targetType} onChange={(e) => setInForm({ ...inForm, targetType: e.target.value })}>
                <option value="RESERVOIR">Reservoir (Seawater Intake)</option>
                <option value="SALTPAN">Saltpan Water Entry</option>
              </select>
            </div>
            {inForm.targetType === 'RESERVOIR' ? (
              <div className="form-group">
                <label className="form-label">Reservoir *</label>
                <select className="form-control" required value={inForm.reservoirId} onChange={(e) => setInForm({ ...inForm, reservoirId: e.target.value })}>
                  <option value="">Select Reservoir</option>
                  {reservoirs.map((r) => <option key={r.ReservoirId} value={r.ReservoirId}>{r.ReservoirName}</option>)}
                </select>
              </div>
            ) : (
              <div className="form-group">
                <label className="form-label">Saltpan *</label>
                <select className="form-control" required value={inForm.saltpanId} onChange={(e) => setInForm({ ...inForm, saltpanId: e.target.value })}>
                  <option value="">Select Saltpan</option>
                  {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
                </select>
              </div>
            )}
            <div className="form-group">
              <label className="form-label">Intake / Received (KL)</label>
              <input type="number" step="0.01" min="0" className="form-control" value={inForm.intakeKL} onChange={(e) => setInForm({ ...inForm, intakeKL: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Outflow (KL)</label>
              <input type="number" step="0.01" min="0" className="form-control" value={inForm.outflowKL} onChange={(e) => setInForm({ ...inForm, outflowKL: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Evaporation / Seepage Loss (KL)</label>
              <input type="number" step="0.01" min="0" className="form-control" value={inForm.lossKL} onChange={(e) => setInForm({ ...inForm, lossKL: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Measured Water Level (cm)</label>
              <input type="number" step="0.1" min="0" className="form-control" value={inForm.waterLevelCm} onChange={(e) => setInForm({ ...inForm, waterLevelCm: e.target.value })} />
            </div>
            <div className="form-group full">
              <label className="form-label">Remarks</label>
              <input className="form-control" value={inForm.remarks} onChange={(e) => setInForm({ ...inForm, remarks: e.target.value })} />
            </div>
          </div>
          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setIntakeModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Water Entry</button>
          </div>
        </form>
      </Modal>}
    </div>
  );
}
