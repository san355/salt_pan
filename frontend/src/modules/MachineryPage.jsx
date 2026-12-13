import { useEffect, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, ClipboardEdit, IndianRupee, Plus, Settings2, Wrench,
} from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import KpiCard from '../components/KpiCard';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatCurrency, formatDate, formatNumber, todayIso } from '../utils/formatters';
import { formatPanLabel } from '../utils/panDisplay';

export default function MachineryPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [tab, setTab] = useState('fleet');

  // New Machine Master & Supervisor Status Logs
  const [machines, setMachines] = useState([]);
  const [machineSummary, setMachineSummary] = useState({
    totalMachineTypes: 0,
    totalFixedCount: 0,
    totalInUse: 0,
    totalNotInUse: 0,
    totalIssueNotWorking: 0,
    totalGivenForRepair: 0,
    totalRepairCost: 0,
  });
  const [statusLogs, setStatusLogs] = useState([]);
  const [filterMachineId, setFilterMachineId] = useState('');

  // Existing Breakdown / Maintenance / Equipment states
  const [maintLogs, setMaintLogs] = useState([]);
  const [breakdowns, setBreakdowns] = useState([]);
  const [equipment, setEquipment] = useState([]);
  const [saltpans, setSaltpans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshVersion, setRefreshVersion] = useState(0);

  // Modals
  const [addMachineModal, setAddMachineModal] = useState(false);
  const [statusModal, setStatusModal] = useState(false);
  const [maintModal, setMaintModal] = useState(false);
  const [bdModal, setBdModal] = useState(false);
  const [resolveTarget, setResolveTarget] = useState(null);
  const [resolveForm, setResolveForm] = useState({ actualDowntimeHours: '0', repairCost: '0', resolutionNotes: '' });

  const [machineForm, setMachineForm] = useState({
    machineName: '',
    totalCount: '1',
    machineCode: '',
    machineType: 'PUMP',
    location: '',
    remarks: '',
  });

  const [statusForm, setStatusForm] = useState({
    machineId: '',
    entryDate: todayIso(),
    saltpanId: '',
    inUseCount: '0',
    notInUseCount: '0',
    issueNotWorkingCount: '0',
    issueDetails: '',
    givenForRepairCount: '0',
    repairCost: '0',
    repairStatus: 'NONE',
    vendorOrTechnician: '',
    expectedReturnDate: '',
    remarks: '',
  });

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
    const logsQuery = filterMachineId
      ? `/machine-status-logs?limit=100&machineId=${filterMachineId}`
      : '/machine-status-logs?limit=100';

    Promise.all([
      axiosClient.get('/machines'),
      axiosClient.get(logsQuery),
      axiosClient.get('/maintenance-logs?limit=50'),
      axiosClient.get('/breakdowns?limit=50'),
      axiosClient.get('/equipment?limit=100'),
    ]).then(([mRes, sLogsRes, maintenanceResponse, breakdownsResponse, eqRes]) => {
      if (!active) return;
      setMachines(mRes.data.data || []);
      if (mRes.data.summary) setMachineSummary(mRes.data.summary);
      setStatusLogs(sLogsRes.data.data || []);
      setMaintLogs(maintenanceResponse.data.data || []);
      setBreakdowns(breakdownsResponse.data.data || []);
      setEquipment(eqRes.data.data || []);
    }).catch((error) => {
      if (active) toast.error(getErrorMessage(error));
    }).finally(() => {
      if (active) setLoading(false);
    });

    return () => { active = false; };
  }, [toast, refreshVersion, filterMachineId]);

  const refreshData = () => {
    setLoading(true);
    setRefreshVersion((version) => version + 1);
  };

  const canManage = user?.role === 'MANAGER';
  const canWrite = user?.role === 'SUPERVISOR';
  const canEnterStatus = ['SUPERVISOR', 'MANAGER'].includes(user?.role);

  const openStatusModalForMachine = (machine = null) => {
    setStatusForm({
      machineId: machine ? String(machine.MachineId) : (machines[0] ? String(machines[0].MachineId) : ''),
      entryDate: todayIso(),
      saltpanId: '',
      inUseCount: machine ? String(machine.LatestInUseCount ?? 0) : '0',
      notInUseCount: machine ? String(machine.LatestNotInUseCount ?? 0) : '0',
      issueNotWorkingCount: machine ? String(machine.LatestIssueNotWorkingCount ?? 0) : '0',
      issueDetails: machine?.LatestIssueDetails || '',
      givenForRepairCount: machine ? String(machine.LatestGivenForRepairCount ?? 0) : '0',
      repairCost: '0',
      repairStatus: machine?.LatestRepairStatus || 'NONE',
      vendorOrTechnician: machine?.LatestVendorOrTechnician || '',
      expectedReturnDate: '',
      remarks: '',
    });
    setStatusModal(true);
  };

  const handleAddMachineSubmit = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post('/machines', {
        machineName: machineForm.machineName,
        totalCount: Number(machineForm.totalCount),
        machineCode: machineForm.machineCode || null,
        machineType: machineForm.machineType || 'GENERAL',
        location: machineForm.location || null,
        remarks: machineForm.remarks || null,
      });
      toast.success('Machine added with fixed total count');
      setAddMachineModal(false);
      setMachineForm({
        machineName: '',
        totalCount: '1',
        machineCode: '',
        machineType: 'PUMP',
        location: '',
        remarks: '',
      });
      refreshData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleStatusLogSubmit = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post('/machine-status-logs', {
        machineId: Number(statusForm.machineId),
        entryDate: statusForm.entryDate,
        saltpanId: statusForm.saltpanId ? Number(statusForm.saltpanId) : null,
        inUseCount: Number(statusForm.inUseCount || 0),
        notInUseCount: Number(statusForm.notInUseCount || 0),
        issueNotWorkingCount: Number(statusForm.issueNotWorkingCount || 0),
        issueDetails: statusForm.issueDetails || null,
        givenForRepairCount: Number(statusForm.givenForRepairCount || 0),
        repairCost: Number(statusForm.repairCost || 0),
        repairStatus: statusForm.repairStatus,
        vendorOrTechnician: statusForm.vendorOrTechnician || null,
        expectedReturnDate: statusForm.expectedReturnDate || null,
        remarks: statusForm.remarks || null,
      });
      toast.success('Machine status & repair details saved');
      setStatusModal(false);
      refreshData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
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

  const selectedMachine = machines.find((m) => String(m.MachineId) === String(statusForm.machineId));
  const enteredCountSum =
    Number(statusForm.inUseCount || 0) +
    Number(statusForm.notInUseCount || 0) +
    Number(statusForm.issueNotWorkingCount || 0);

  return (
    <div>
      <PageHeader
        title="Machinery Management, Usage & Repair Tracking"
        subtitle={
          canManage
            ? 'Add machine names with their fixed total counts, and monitor supervisor usage, issues, and repair costs.'
            : canWrite
              ? 'View fixed machine counts and submit daily in-use, idle, issue, repair count, and repair cost details.'
              : 'Executive view of all fixed machine counts, usage status, reported issues, repairs, and costs.'
        }
        actions={
          <div className="flex-gap">
            {canManage && (
              <button type="button" className="btn btn-primary" onClick={() => setAddMachineModal(true)}>
                <Plus size={15} /> Add Machine (Fixed Count)
              </button>
            )}
            {canEnterStatus && (
              <button
                type="button"
                className="btn btn-teal"
                onClick={() => openStatusModalForMachine(null)}
                disabled={machines.length === 0}
                title={machines.length === 0 ? 'Add machines first' : 'Enter machine usage, issues & repair details'}
              >
                <ClipboardEdit size={15} /> Enter Machine Status &amp; Issues
              </button>
            )}
            {canWrite && (
              <>
                <button type="button" className="btn btn-outline" onClick={() => setMaintModal(true)}>
                  <Plus size={15} /> Maintenance Request
                </button>
                <button type="button" className="btn btn-danger" onClick={() => setBdModal(true)}>
                  <AlertTriangle size={15} /> Report Breakdown
                </button>
              </>
            )}
          </div>
        }
      />

      {/* Easy-to-see Summary KPIs for MD, Manager, and Supervisor */}
      <div className="kpi-grid">
        <KpiCard
          label="Fixed Total Machines"
          value={formatNumber(machineSummary.totalFixedCount, 0)}
          meta={`${machineSummary.totalMachineTypes} machine type(s)`}
          icon={Settings2}
          variant="navy"
        />
        <KpiCard
          label="Machines In Use"
          value={formatNumber(machineSummary.totalInUse, 0)}
          icon={CheckCircle2}
          variant="teal"
        />
        <KpiCard
          label="Machines Not In Use"
          value={formatNumber(machineSummary.totalNotInUse, 0)}
          icon={Wrench}
        />
        <KpiCard
          label="Issues / Not Working"
          value={formatNumber(machineSummary.totalIssueNotWorking, 0)}
          icon={AlertTriangle}
          variant={machineSummary.totalIssueNotWorking > 0 ? 'danger' : 'teal'}
        />
        <KpiCard
          label="Given for Repair"
          value={formatNumber(machineSummary.totalGivenForRepair, 0)}
          icon={Wrench}
          variant={machineSummary.totalGivenForRepair > 0 ? 'warning' : 'navy'}
        />
        <KpiCard
          label="Total Repair Cost"
          value={formatCurrency(machineSummary.totalRepairCost)}
          icon={IndianRupee}
          variant="navy"
        />
      </div>

      <div className="tab-bar">
        <button type="button" className={`tab-btn ${tab === 'fleet' ? 'active' : ''}`} onClick={() => setTab('fleet')}>
          All Machinery Details Grid
        </button>
        <button type="button" className={`tab-btn ${tab === 'statusLogs' ? 'active' : ''}`} onClick={() => setTab('statusLogs')}>
          Supervisor Status & Repair Logs
        </button>
        <button type="button" className={`tab-btn ${tab === 'breakdowns' ? 'active' : ''}`} onClick={() => setTab('breakdowns')}>
          Breakdowns & Downtime
        </button>
        <button type="button" className={`tab-btn ${tab === 'maintenance' ? 'active' : ''}`} onClick={() => setTab('maintenance')}>
          Maintenance Logs
        </button>
        <button type="button" className={`tab-btn ${tab === 'equipment' ? 'active' : ''}`} onClick={() => setTab('equipment')}>
          Equipment Master
        </button>
      </div>

      {/* Tab 1: All Machinery Details (Live Grid + Table) */}
      {tab === 'fleet' && (
        <div className="space-y-4">
          <div className="card mb-4">
            <div className="card-header">
              <span className="card-title">
                All Machinery Details Grid (Fixed Count + Latest In Use, Idle, Issues &amp; Repair Details)
              </span>
            </div>
            {machines.length === 0 ? (
              <div className="state-box-sm" style={{ padding: 24 }}>
                {canManage
                  ? 'No machines added yet. Click "Add Machine (Fixed Count)" above to populate the machinery grid.'
                  : 'No machines added yet by Manager.'}
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))',
                  gap: 14,
                  padding: 14,
                }}
              >
                {machines.map((m) => (
                  <div
                    key={m.MachineId}
                    style={{
                      border: '1px solid var(--color-border)',
                      borderRadius: 'var(--radius-lg)',
                      padding: 14,
                      background: 'var(--color-surface-alt)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--color-text)' }}>{m.MachineName}</div>
                        <div className="text-muted" style={{ fontSize: 12 }}>
                          {m.MachineCode} · {m.MachineType}{m.Location ? ` · ${m.Location}` : ''}
                        </div>
                      </div>
                      <span className="status-badge badge-info" style={{ fontWeight: 700 }}>
                        Total: {m.TotalCount}
                      </span>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, fontSize: 12.5 }}>
                      <div style={{ background: '#dcfce7', color: '#166534', padding: '6px 8px', borderRadius: 6 }}>
                        In Use: <strong>{m.LatestInUseCount ?? 0}</strong>
                      </div>
                      <div style={{ background: '#f1f5f9', color: '#334155', padding: '6px 8px', borderRadius: 6 }}>
                        Not In Use: <strong>{m.LatestNotInUseCount ?? 0}</strong>
                      </div>
                      <div style={{ background: (m.LatestIssueNotWorkingCount || 0) > 0 ? '#fee2e2' : '#f8fafc', color: (m.LatestIssueNotWorkingCount || 0) > 0 ? '#991b1b' : '#475569', padding: '6px 8px', borderRadius: 6 }}>
                        Issues / Down: <strong>{m.LatestIssueNotWorkingCount ?? 0}</strong>
                      </div>
                      <div style={{ background: (m.LatestGivenForRepairCount || 0) > 0 ? '#fef3c7' : '#f8fafc', color: (m.LatestGivenForRepairCount || 0) > 0 ? '#92400e' : '#475569', padding: '6px 8px', borderRadius: 6 }}>
                        Given Repair: <strong>{m.LatestGivenForRepairCount ?? 0}</strong>
                      </div>
                    </div>

                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)', borderTop: '1px solid var(--color-border)', paddingTop: 8 }}>
                      <div><strong>Repair Cost:</strong> {formatCurrency(m.CumulativeRepairCost)} {Number(m.LatestRepairCost || 0) > 0 ? `(Latest: ${formatCurrency(m.LatestRepairCost)})` : ''}</div>
                      <div><strong>Issue / Repair:</strong> {m.LatestIssueDetails || 'No active issues'}</div>
                      {(m.LatestVendorOrTechnician || (m.LatestRepairStatus && m.LatestRepairStatus !== 'NONE')) && (
                        <div>
                          {m.LatestRepairStatus !== 'NONE' ? `Status: ${m.LatestRepairStatus}` : ''}
                          {m.LatestVendorOrTechnician ? ` · Tech/Vendor: ${m.LatestVendorOrTechnician}` : ''}
                        </div>
                      )}
                      <div>
                        <strong>Last Updated:</strong>{' '}
                        {m.LatestEntryDate ? `${formatDate(m.LatestEntryDate)} (${m.LatestEnteredByName || '-'})` : 'Pending entry'}
                      </div>
                    </div>

                    {canEnterStatus && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => openStatusModalForMachine(m)}
                      >
                        <ClipboardEdit size={13} /> Update Count &amp; Details
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-header">
              <span className="card-title">
                Machinery Details Table
              </span>
            </div>
            <DataTable
            keyField="MachineId"
            loading={loading}
            rows={machines}
            emptyMessage={
              canManage
                ? 'No machines added yet. Click "Add Machine (Fixed Count)" to add machines.'
                : 'No machines added yet by Manager.'
            }
            columns={[
              {
                key: 'MachineName',
                label: 'Machine Name',
                render: (r) => (
                  <div>
                    <div style={{ fontWeight: 700 }}>{r.MachineName}</div>
                    <div className="text-muted" style={{ fontSize: 11.5 }}>
                      {r.MachineCode} · {r.MachineType}{r.Location ? ` · ${r.Location}` : ''}
                    </div>
                  </div>
                ),
              },
              {
                key: 'TotalCount',
                label: 'Fixed Total',
                align: 'center',
                render: (r) => (
                  <span className="status-badge badge-info" style={{ fontWeight: 700 }}>
                    Fixed: {r.TotalCount}
                  </span>
                ),
              },
              {
                key: 'LatestInUseCount',
                label: 'In Use',
                align: 'center',
                render: (r) => (
                  <span className="status-badge badge-success">{r.LatestInUseCount ?? 0}</span>
                ),
              },
              {
                key: 'LatestNotInUseCount',
                label: 'Not In Use',
                align: 'center',
                render: (r) => (
                  <span className="status-badge badge-neutral">{r.LatestNotInUseCount ?? 0}</span>
                ),
              },
              {
                key: 'LatestIssueNotWorkingCount',
                label: 'Issue / Not Working',
                align: 'center',
                render: (r) => (
                  <span className={`status-badge ${(r.LatestIssueNotWorkingCount || 0) > 0 ? 'badge-danger' : 'badge-neutral'}`}>
                    {r.LatestIssueNotWorkingCount ?? 0}
                  </span>
                ),
              },
              {
                key: 'LatestGivenForRepairCount',
                label: 'Given for Repair',
                align: 'center',
                render: (r) => (
                  <span className={`status-badge ${(r.LatestGivenForRepairCount || 0) > 0 ? 'badge-warning' : 'badge-neutral'}`}>
                    {r.LatestGivenForRepairCount ?? 0}
                  </span>
                ),
              },
              {
                key: 'LatestIssueDetails',
                label: 'Reported Issues & Repair Details',
                render: (r) => (
                  <div style={{ maxWidth: 260 }}>
                    {r.LatestIssueDetails ? (
                      <div style={{ fontSize: 12.5 }}>{r.LatestIssueDetails}</div>
                    ) : (
                      <span className="text-muted">No active issues</span>
                    )}
                    {(r.LatestVendorOrTechnician || r.LatestRepairStatus !== 'NONE') && (
                      <div className="text-muted" style={{ fontSize: 11, marginTop: 2 }}>
                        {r.LatestRepairStatus !== 'NONE' ? `Status: ${r.LatestRepairStatus}` : ''}
                        {r.LatestVendorOrTechnician ? ` · Tech/Vendor: ${r.LatestVendorOrTechnician}` : ''}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                key: 'CumulativeRepairCost',
                label: 'Repair Cost',
                align: 'right',
                render: (r) => (
                  <div>
                    <div style={{ fontWeight: 600 }}>{formatCurrency(r.CumulativeRepairCost)}</div>
                    {Number(r.LatestRepairCost || 0) > 0 && (
                      <div className="text-muted" style={{ fontSize: 11 }}>
                        Latest: {formatCurrency(r.LatestRepairCost)}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                key: 'LatestEntryDate',
                label: 'Last Updated',
                render: (r) => (
                  r.LatestEntryDate ? (
                    <div style={{ fontSize: 12 }}>
                      <div>{formatDate(r.LatestEntryDate)}</div>
                      <div className="text-muted" style={{ fontSize: 11 }}>{r.LatestEnteredByName}</div>
                    </div>
                  ) : (
                    <span className="text-muted">Pending Supervisor Entry</span>
                  )
                ),
              },
              ...(canEnterStatus
                ? [{
                    key: 'actions',
                    label: 'Action',
                    render: (r) => (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => openStatusModalForMachine(r)}
                      >
                        <ClipboardEdit size={13} /> Update Status
                      </button>
                    ),
                  }]
                : []),
            ]}
          />
          </div>
        </div>
      )}

      {/* Tab 2: Supervisor Status & Repair Logs History */}
      {tab === 'statusLogs' && (
        <div className="card">
          <div className="card-header">
            <span className="card-title">Supervisor Machine Usage, Issues & Repair History</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <select
                className="form-control"
                style={{ width: 'auto', minWidth: 200 }}
                value={filterMachineId}
                onChange={(e) => setFilterMachineId(e.target.value)}
              >
                <option value="">All Machines</option>
                {machines.map((m) => (
                  <option key={m.MachineId} value={m.MachineId}>
                    {m.MachineName} (Fixed: {m.TotalCount})
                  </option>
                ))}
              </select>
            </div>
          </div>
          <DataTable
            keyField="StatusLogId"
            loading={loading}
            rows={statusLogs}
            emptyMessage="No supervisor machine status entries logged yet."
            columns={[
              { key: 'EntryDate', label: 'Date', render: (r) => formatDate(r.EntryDate) },
              {
                key: 'MachineName',
                label: 'Machine',
                render: (r) => (
                  <div>
                    <div style={{ fontWeight: 600 }}>{r.MachineName}</div>
                    <div className="text-muted" style={{ fontSize: 11 }}>Fixed Total: {r.FixedTotalCount}</div>
                  </div>
                ),
              },
              { key: 'InUseCount', label: 'In Use', align: 'center' },
              { key: 'NotInUseCount', label: 'Not In Use', align: 'center' },
              {
                key: 'IssueNotWorkingCount',
                label: 'Issue / Broken',
                align: 'center',
                render: (r) => (
                  <span className={`status-badge ${r.IssueNotWorkingCount > 0 ? 'badge-danger' : 'badge-neutral'}`}>
                    {r.IssueNotWorkingCount}
                  </span>
                ),
              },
              { key: 'IssueDetails', label: 'Issue Details', render: (r) => r.IssueDetails || '-' },
              { key: 'GivenForRepairCount', label: 'Sent for Repair', align: 'center' },
              { key: 'RepairCost', label: 'Repair Cost', align: 'right', render: (r) => formatCurrency(r.RepairCost) },
              { key: 'RepairStatus', label: 'Repair Status', render: (r) => <StatusBadge status={r.RepairStatus} /> },
              { key: 'VendorOrTechnician', label: 'Technician / Vendor', render: (r) => r.VendorOrTechnician || '-' },
              { key: 'ExpectedReturnDate', label: 'Expected Return', render: (r) => (r.ExpectedReturnDate ? formatDate(r.ExpectedReturnDate) : '-') },
              { key: 'PanNumber', label: 'Saltpan', render: (r) => r.PanNumber || 'General' },
              { key: 'Remarks', label: 'Other Details', render: (r) => r.Remarks || '-' },
              { key: 'EnteredByName', label: 'Entered By' },
            ]}
          />
        </div>
      )}

      {/* Existing Tab 3: Breakdowns */}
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

      {/* Existing Tab 4: Maintenance */}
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

      {/* Existing Tab 5: Equipment Master */}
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

      {/* Manager Modal: Add Machine Name & Fixed Total Count */}
      {canManage && (
        <Modal isOpen={addMachineModal} onClose={() => setAddMachineModal(false)} title="Add Machine (Fixed Total Count)">
          <form onSubmit={handleAddMachineSubmit}>
            <div className="alert-banner info mb-3" style={{ fontSize: 12.5 }}>
              Total count is saved as a fixed master value visible to MD and Supervisors.
            </div>
            <div className="form-grid">
              <div className="form-group">
                <label className="form-label">Machine Name *</label>
                <input
                  className="form-control"
                  required
                  placeholder="e.g., Brine Pump 10HP"
                  value={machineForm.machineName}
                  onChange={(e) => setMachineForm({ ...machineForm, machineName: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Fixed Total Count *</label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  className="form-control"
                  required
                  value={machineForm.totalCount}
                  onChange={(e) => setMachineForm({ ...machineForm, totalCount: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Machine Type</label>
                <select
                  className="form-control"
                  value={machineForm.machineType}
                  onChange={(e) => setMachineForm({ ...machineForm, machineType: e.target.value })}
                >
                  <option value="PUMP">Pump</option>
                  <option value="MOTOR">Motor</option>
                  <option value="HARVESTER">Harvester</option>
                  <option value="CONVEYOR">Conveyor</option>
                  <option value="GENERATOR">Generator</option>
                  <option value="TRACTOR">Tractor / Loader</option>
                  <option value="GENERAL">General / Other</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Location / Site</label>
                <input
                  className="form-control"
                  placeholder="e.g., Thoothukudi / All Sites"
                  value={machineForm.location}
                  onChange={(e) => setMachineForm({ ...machineForm, location: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Machine Code (Optional)</label>
                <input
                  className="form-control"
                  placeholder="Auto-generated if blank"
                  value={machineForm.machineCode}
                  onChange={(e) => setMachineForm({ ...machineForm, machineCode: e.target.value })}
                />
              </div>
              <div className="form-group full">
                <label className="form-label">Remarks / Specifications</label>
                <textarea
                  rows={2}
                  className="form-control"
                  value={machineForm.remarks}
                  onChange={(e) => setMachineForm({ ...machineForm, remarks: e.target.value })}
                />
              </div>
            </div>
            <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" onClick={() => setAddMachineModal(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Save Fixed Machine</button>
            </div>
          </form>
        </Modal>
      )}

      {/* Supervisor / Manager Modal: Enter Machine Usage, Issues, Given for Repair & Repair Cost */}
      {canEnterStatus && (
        <Modal isOpen={statusModal} onClose={() => setStatusModal(false)} title="Enter Machine Usage, Issues & Repair Details">
          <form onSubmit={handleStatusLogSubmit}>
            {selectedMachine && (
              <div className="alert-banner info mb-3" style={{ fontSize: 12.5 }}>
                <strong>{selectedMachine.MachineName}</strong> — Fixed Total Count: <strong>{selectedMachine.TotalCount}</strong>
                {' · '}
                Entered (In Use + Not In Use + Issue/Not Working): <strong>{enteredCountSum}</strong> / {selectedMachine.TotalCount}
              </div>
            )}
            <div className="form-grid">
              <div className="form-group">
                <label className="form-label">Machine *</label>
                <select
                  className="form-control"
                  required
                  value={statusForm.machineId}
                  onChange={(e) => setStatusForm({ ...statusForm, machineId: e.target.value })}
                >
                  <option value="">Select Machine</option>
                  {machines.map((m) => (
                    <option key={m.MachineId} value={m.MachineId}>
                      {m.MachineName} (Fixed Total: {m.TotalCount})
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Entry Date *</label>
                <input
                  type="date"
                  className="form-control"
                  required
                  value={statusForm.entryDate}
                  onChange={(e) => setStatusForm({ ...statusForm, entryDate: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Saltpan (Optional)</label>
                <select
                  className="form-control"
                  value={statusForm.saltpanId}
                  onChange={(e) => setStatusForm({ ...statusForm, saltpanId: e.target.value })}
                >
                  <option value="">General / All Assigned Pans</option>
                  {saltpans.map((p) => (
                    <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Machines In Use *</label>
                <input
                  type="number"
                  min="0"
                  max={selectedMachine?.TotalCount ?? undefined}
                  className="form-control"
                  required
                  value={statusForm.inUseCount}
                  onChange={(e) => setStatusForm({ ...statusForm, inUseCount: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Machines Not In Use *</label>
                <input
                  type="number"
                  min="0"
                  max={selectedMachine?.TotalCount ?? undefined}
                  className="form-control"
                  required
                  value={statusForm.notInUseCount}
                  onChange={(e) => setStatusForm({ ...statusForm, notInUseCount: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Issue & Not Working Count *</label>
                <input
                  type="number"
                  min="0"
                  max={selectedMachine?.TotalCount ?? undefined}
                  className="form-control"
                  required
                  value={statusForm.issueNotWorkingCount}
                  onChange={(e) => setStatusForm({ ...statusForm, issueNotWorkingCount: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Given to be Repaired Count *</label>
                <input
                  type="number"
                  min="0"
                  max={selectedMachine?.TotalCount ?? undefined}
                  className="form-control"
                  required
                  value={statusForm.givenForRepairCount}
                  onChange={(e) => setStatusForm({ ...statusForm, givenForRepairCount: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Repair Cost Given (₹)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="form-control"
                  value={statusForm.repairCost}
                  onChange={(e) => setStatusForm({ ...statusForm, repairCost: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Repair Status</label>
                <select
                  className="form-control"
                  value={statusForm.repairStatus}
                  onChange={(e) => setStatusForm({ ...statusForm, repairStatus: e.target.value })}
                >
                  <option value="NONE">None</option>
                  <option value="IN_REPAIR">In Repair</option>
                  <option value="PARTIALLY_REPAIRED">Partially Repaired</option>
                  <option value="COMPLETED">Completed</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Technician / Repair Shop</label>
                <input
                  className="form-control"
                  placeholder="Technician or workshop name"
                  value={statusForm.vendorOrTechnician}
                  onChange={(e) => setStatusForm({ ...statusForm, vendorOrTechnician: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Expected Return Date</label>
                <input
                  type="date"
                  className="form-control"
                  value={statusForm.expectedReturnDate}
                  onChange={(e) => setStatusForm({ ...statusForm, expectedReturnDate: e.target.value })}
                />
              </div>
              <div className="form-group full">
                <label className="form-label">
                  Machine Issues {Number(statusForm.issueNotWorkingCount || 0) > 0 ? '*' : '(Optional)'}
                </label>
                <textarea
                  rows={2}
                  className="form-control"
                  required={Number(statusForm.issueNotWorkingCount || 0) > 0}
                  placeholder="Describe the exact machine issue(s)..."
                  value={statusForm.issueDetails}
                  onChange={(e) => setStatusForm({ ...statusForm, issueDetails: e.target.value })}
                />
              </div>
              <div className="form-group full">
                <label className="form-label">Other Details / Remarks</label>
                <textarea
                  rows={2}
                  className="form-control"
                  placeholder="Additional notes, parts replaced, spare details..."
                  value={statusForm.remarks}
                  onChange={(e) => setStatusForm({ ...statusForm, remarks: e.target.value })}
                />
              </div>
            </div>
            <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" onClick={() => setStatusModal(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Submit Machine Status</button>
            </div>
          </form>
        </Modal>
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
