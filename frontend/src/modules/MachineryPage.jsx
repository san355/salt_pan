import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Plus, Wrench } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatCurrency, formatDate, formatNumber, todayIso } from '../utils/formatters';
import { formatPanLabel } from '../utils/panDisplay';

export default function MachineryPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [tab, setTab] = useState('breakdowns');
  const [maintLogs, setMaintLogs] = useState([]);
  const [breakdowns, setBreakdowns] = useState([]);
  const [equipment, setEquipment] = useState([]);
  const [saltpans, setSaltpans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshVersion, setRefreshVersion] = useState(0);

  const [maintModal, setMaintModal] = useState(false);
  const [bdModal, setBdModal] = useState(false);
  const [resolveTarget, setResolveTarget] = useState(null);
  const [resolveForm, setResolveForm] = useState({ actualDowntimeHours: '0', repairCost: '0', resolutionNotes: '' });

  const [mForm, setMForm] = useState({
    equipmentId: '',
    saltpanId: '',
    maintenanceType: 'CORRECTIVE',
    requestDate: todayIso(),
    issueDescription: '',
    assignedTechnician: '',
    repairCost: '0',
    downtimeHours: '0',
    status: 'PENDING',
  });
  const [bForm, setBForm] = useState({
    equipmentId: '',
    saltpanId: '',
    problemDescription: '',
    severity: 'HIGH',
    assignedTechnician: '',
    estimatedDowntimeHours: '',
  });

  useEffect(() => {
    Promise.all([
      axiosClient.get('/equipment?limit=100'),
      axiosClient.get('/saltpans?limit=100'),
    ]).then(([eRes, pRes]) => {
      setEquipment(eRes.data.data || []);
      setSaltpans(pRes.data.data || []);
    }).catch((error) => {
      toast.error(getErrorMessage(error));
    });
  }, [toast]);

  useEffect(() => {
    let active = true;
    Promise.all([
      axiosClient.get('/maintenance-logs?limit=50'),
      axiosClient.get('/breakdowns?limit=50'),
    ]).then(([maintenanceResponse, breakdownsResponse]) => {
      if (!active) return;
      setMaintLogs(maintenanceResponse.data.data || []);
      setBreakdowns(breakdownsResponse.data.data || []);
    }).catch((error) => {
      if (active) toast.error(getErrorMessage(error));
    }).finally(() => {
      if (active) setLoading(false);
    });

    return () => { active = false; };
  }, [toast, refreshVersion]);

  const refreshData = () => {
    setLoading(true);
    setRefreshVersion((version) => version + 1);
  };

  const handleMaintSubmit = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post('/maintenance-logs', {
        ...mForm,
        equipmentId: Number(mForm.equipmentId),
        saltpanId: mForm.saltpanId ? Number(mForm.saltpanId) : null,
        repairCost: Number(mForm.repairCost || 0),
        downtimeHours: Number(mForm.downtimeHours || 0),
      });
      toast.success('Maintenance log created');
      setMaintModal(false);
      refreshData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleBdSubmit = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post('/breakdowns', {
        ...bForm,
        equipmentId: Number(bForm.equipmentId),
        saltpanId: bForm.saltpanId ? Number(bForm.saltpanId) : null,
        estimatedDowntimeHours: bForm.estimatedDowntimeHours ? Number(bForm.estimatedDowntimeHours) : null,
      });
      toast.success('Breakdown reported & management notified');
      setBdModal(false);
      refreshData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleResolveSubmit = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.put(`/breakdowns/${resolveTarget.BreakdownId}`, {
        status: 'RESOLVED',
        actualDowntimeHours: Number(resolveForm.actualDowntimeHours || 0),
        repairCost: Number(resolveForm.repairCost || 0),
        resolutionNotes: resolveForm.resolutionNotes,
      });
      toast.success('Breakdown resolved & equipment restored to WORKING');
      setResolveTarget(null);
      refreshData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const completeMaintenance = async (row) => {
    try {
      await axiosClient.put(`/maintenance-logs/${row.MaintenanceId}`, {
        status: 'COMPLETED',
        completionDate: todayIso(),
      });
      toast.success('Maintenance marked completed');
      refreshData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const canManage = user?.role === 'MANAGER';
  const canWrite = user?.role === 'SUPERVISOR';

  return (
    <div>
      <PageHeader
        title={canWrite ? 'Machinery & Breakdown Entry' : 'Machinery & Breakdown Review'}
        subtitle={canWrite
          ? 'Report breakdowns and maintenance needs for assigned pans.'
          : canManage
            ? 'Review breakdowns, resolve maintenance records, and inspect audit history.'
            : 'Read-only view of equipment, breakdowns, and maintenance records.'}
        actions={canWrite && (
          <>
            <button type="button" className="btn btn-outline" onClick={() => setMaintModal(true)}>
              <Plus size={15} /> Maintenance Request
            </button>
            <button type="button" className="btn btn-danger" onClick={() => setBdModal(true)}>
              <AlertTriangle size={15} /> Report Breakdown
            </button>
          </>
        )}
      />

      <div className="tab-bar">
        <button type="button" className={`tab-btn ${tab === 'breakdowns' ? 'active' : ''}`} onClick={() => setTab('breakdowns')}>Breakdowns & Downtime</button>
        <button type="button" className={`tab-btn ${tab === 'maintenance' ? 'active' : ''}`} onClick={() => setTab('maintenance')}>Maintenance Logs</button>
        <button type="button" className={`tab-btn ${tab === 'equipment' ? 'active' : ''}`} onClick={() => setTab('equipment')}>Live Equipment Status</button>
      </div>

      {tab === 'breakdowns' && (
        <div className="card">
          <DataTable
            keyField="BreakdownId"
            loading={loading}
            rows={breakdowns}
            columns={[
              { key: 'BreakdownDate', label: 'Date', render: (r) => formatDate(r.BreakdownDate) },
              { key: 'EquipmentCode', label: 'Equipment', render: (r) => `${r.EquipmentCode} — ${r.EquipmentName}` },
              { key: 'ProblemDescription', label: 'Problem Description' },
              { key: 'Severity', label: 'Severity', render: (r) => <StatusBadge status={r.Severity} /> },
              { key: 'ActualDowntimeHours', label: 'Downtime (h)', align: 'right', render: (r) => formatNumber(r.ActualDowntimeHours, 1) },
              { key: 'RepairCost', label: 'Repair Cost', align: 'right', render: (r) => formatCurrency(r.RepairCost) },
              { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
              {
                key: 'actions',
                label: 'Action',
                render: (r) => canManage && r.Status !== 'RESOLVED' && (
                  <button
                    type="button"
                    className="btn btn-success btn-sm"
                    onClick={() => {
                      setResolveTarget(r);
                      setResolveForm({ actualDowntimeHours: '2', repairCost: '0', resolutionNotes: '' });
                    }}
                  >
                    <CheckCircle2 size={13} /> Resolve
                  </button>
                ),
              },
            ]}
          />
        </div>
      )}

      {tab === 'maintenance' && (
        <div className="card">
          <DataTable
            keyField="MaintenanceId"
            loading={loading}
            rows={maintLogs}
            columns={[
              { key: 'RequestDate', label: 'Date', render: (r) => formatDate(r.RequestDate) },
              { key: 'EquipmentCode', label: 'Equipment', render: (r) => `${r.EquipmentCode} — ${r.EquipmentName}` },
              { key: 'MaintenanceType', label: 'Type' },
              { key: 'IssueDescription', label: 'Issue' },
              { key: 'AssignedTechnician', label: 'Technician', render: (r) => r.AssignedTechnician || '-' },
              { key: 'DowntimeHours', label: 'Downtime (h)', align: 'right', render: (r) => formatNumber(r.DowntimeHours, 1) },
              { key: 'RepairCost', label: 'Cost', align: 'right', render: (r) => formatCurrency(r.RepairCost) },
              { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
              {
                key: 'actions',
                label: 'Action',
                render: (r) => canManage && r.Status !== 'COMPLETED' && (
                  <button type="button" className="btn btn-teal btn-sm" onClick={() => completeMaintenance(r)}>
                    <Wrench size={13} /> Mark Complete
                  </button>
                ),
              },
            ]}
          />
        </div>
      )}

      {tab === 'equipment' && (
        <div className="card">
          <DataTable
            keyField="EquipmentId"
            rows={equipment}
            columns={[
              { key: 'EquipmentCode', label: 'Code' },
              { key: 'EquipmentType', label: 'Type' },
              { key: 'EquipmentName', label: 'Equipment Name' },
              { key: 'Location', label: 'Location' },
              { key: 'PanNumber', label: 'Saltpan / Reservoir', render: (r) => r.PanNumber || r.ReservoirName || 'General' },
              { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
            ]}
          />
        </div>
      )}

      {canWrite && <Modal isOpen={maintModal} onClose={() => setMaintModal(false)} title="Create Maintenance Request">
        <form onSubmit={handleMaintSubmit}>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Equipment *</label>
              <select className="form-control" required value={mForm.equipmentId} onChange={(e) => setMForm({ ...mForm, equipmentId: e.target.value })}>
                <option value="">Select Equipment</option>
                {equipment.map((eq) => <option key={eq.EquipmentId} value={eq.EquipmentId}>{eq.EquipmentCode} — {eq.EquipmentName}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Assigned saltpan *</label>
              <select className="form-control" required value={mForm.saltpanId} onChange={(e) => setMForm({ ...mForm, saltpanId: e.target.value })}>
                <option value="">Select assigned saltpan</option>
                {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Maintenance Type</label>
              <select className="form-control" value={mForm.maintenanceType} onChange={(e) => setMForm({ ...mForm, maintenanceType: e.target.value })}>
                <option value="PREVENTIVE">Preventive</option>
                <option value="CORRECTIVE">Corrective</option>
                <option value="EMERGENCY">Emergency</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Request Date *</label>
              <input type="date" className="form-control" required value={mForm.requestDate} onChange={(e) => setMForm({ ...mForm, requestDate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Assigned Technician</label>
              <input className="form-control" value={mForm.assignedTechnician} onChange={(e) => setMForm({ ...mForm, assignedTechnician: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Estimated Repair Cost (INR)</label>
              <input type="number" min="0" step="0.01" className="form-control" value={mForm.repairCost} onChange={(e) => setMForm({ ...mForm, repairCost: e.target.value })} />
            </div>
            <div className="form-group full">
              <label className="form-label">Issue Description *</label>
              <textarea rows={2} className="form-control" required value={mForm.issueDescription} onChange={(e) => setMForm({ ...mForm, issueDescription: e.target.value })} />
            </div>
          </div>
          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setMaintModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Request</button>
          </div>
        </form>
      </Modal>}

      {canWrite && <Modal isOpen={bdModal} onClose={() => setBdModal(false)} title="Report Machinery Breakdown">
        <form onSubmit={handleBdSubmit}>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Equipment *</label>
              <select className="form-control" required value={bForm.equipmentId} onChange={(e) => setBForm({ ...bForm, equipmentId: e.target.value })}>
                <option value="">Select Equipment</option>
                {equipment.map((eq) => <option key={eq.EquipmentId} value={eq.EquipmentId}>{eq.EquipmentCode} — {eq.EquipmentName}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Assigned saltpan *</label>
              <select className="form-control" required value={bForm.saltpanId} onChange={(e) => setBForm({ ...bForm, saltpanId: e.target.value })}>
                <option value="">Select assigned saltpan</option>
                {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Severity</label>
              <select className="form-control" value={bForm.severity} onChange={(e) => setBForm({ ...bForm, severity: e.target.value })}>
                <option value="LOW">Low</option>
                <option value="MEDIUM">Medium</option>
                <option value="HIGH">High</option>
                <option value="CRITICAL">Critical</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Technician</label>
              <input className="form-control" value={bForm.assignedTechnician} onChange={(e) => setBForm({ ...bForm, assignedTechnician: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Est. Downtime (hrs)</label>
              <input type="number" step="0.5" min="0" className="form-control" value={bForm.estimatedDowntimeHours} onChange={(e) => setBForm({ ...bForm, estimatedDowntimeHours: e.target.value })} />
            </div>
            <div className="form-group full">
              <label className="form-label">Problem Description *</label>
              <textarea rows={3} className="form-control" required value={bForm.problemDescription} onChange={(e) => setBForm({ ...bForm, problemDescription: e.target.value })} />
            </div>
          </div>
          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setBdModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-danger">Report Breakdown</button>
          </div>
        </form>
      </Modal>}

      {canManage && <Modal isOpen={Boolean(resolveTarget)} onClose={() => setResolveTarget(null)} title={`Resolve Breakdown — ${resolveTarget?.EquipmentCode}`} narrow>
        <form onSubmit={handleResolveSubmit}>
          <div className="form-group mb-3">
            <label className="form-label">Actual Downtime (Hours) *</label>
            <input type="number" step="0.1" min="0" className="form-control" required value={resolveForm.actualDowntimeHours} onChange={(e) => setResolveForm({ ...resolveForm, actualDowntimeHours: e.target.value })} />
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Total Repair Cost (INR) *</label>
            <input type="number" step="0.01" min="0" className="form-control" required value={resolveForm.repairCost} onChange={(e) => setResolveForm({ ...resolveForm, repairCost: e.target.value })} />
          </div>
          <div className="form-group mb-4">
            <label className="form-label">Resolution Notes</label>
            <textarea rows={2} className="form-control" value={resolveForm.resolutionNotes} onChange={(e) => setResolveForm({ ...resolveForm, resolutionNotes: e.target.value })} />
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setResolveTarget(null)}>Cancel</button>
            <button type="submit" className="btn btn-success">Confirm Resolved</button>
          </div>
        </form>
      </Modal>}
    </div>
  );
}
