import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, Plus, ShieldAlert, Users, Wallet, X } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import KpiCard from '../components/KpiCard';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatCurrency, formatDate, formatDateTime, formatNumber, todayIso } from '../utils/formatters';
import { formatPanLabel } from '../utils/panDisplay';

export default function LabourPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const canWrite = user?.role === 'SUPERVISOR';
  const canManageEmployees = ['MANAGER', 'MD', 'ADMIN'].includes(user?.role);
  const canReviewPermissions = user?.role === 'MANAGER';
  const canPaySalary = ['MANAGER', 'MD'].includes(user?.role);
  const initialTab = searchParams.get('tab') || 'attendance';
  const tab = searchParams.get('tab') || initialTab;
  const [areaFilter, setAreaFilter] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [empModal, setEmpModal] = useState(false);
  const [empForm, setEmpForm] = useState({
    employeeCode: '',
    name: '',
    department: 'Saltpan Operations',
    designation: 'Worker',
    employmentType: 'PERMANENT',
    location: '',
    saltpanId: '',
    contactNumber: '',
    wageRate: '',
    joiningDate: todayIso(),
  });
  const [attendance, setAttendance] = useState([]);
  const [allocations, setAllocations] = useState([]);
  const [wageSummary, setWageSummary] = useState({ totalWages: 0, employees: [] });
  const [absenceData, setAbsenceData] = useState({ totalAbsences: 0, panSummary: [], records: [] });
  const [areaSupervisors, setAreaSupervisors] = useState([]);
  const [absenceModal, setAbsenceModal] = useState(false);
  const [absenceForm, setAbsenceForm] = useState({
    attendanceDate: todayIso(),
    saltpanId: '',
    shift: 'DAY',
    employeeId: '',
    remarks: '',
  });
  const [employees, setEmployees] = useState([]);
  const [saltpans, setSaltpans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);
  const [permissionRequests, setPermissionRequests] = useState([]);
  const [permModal, setPermModal] = useState(false);
  const [permForm, setPermForm] = useState({
    requestDate: todayIso(),
    saltpanId: '',
    location: '',
    requestedWorkersCount: '',
    reason: '',
    proofPhotoUrl: '',
  });
  const [permRemarks, setPermRemarks] = useState({});
  const [salaryLedger, setSalaryLedger] = useState({
    summary: {
      ledgerDate: todayIso(),
      oldBalance: 0,
      todayWagesEarned: 0,
      todaySalarySent: 0,
      newBalance: 0,
      totalCumulativeWages: 0,
      totalCumulativeSalarySent: 0,
    },
    dailyLedger: [],
    payments: [],
  });
  const [payModal, setPayModal] = useState(false);
  const [payForm, setPayForm] = useState({
    paymentDate: todayIso(),
    amountPaid: '',
    paymentMethod: 'BANK_TRANSFER',
    employeeId: '',
    saltpanId: '',
    referenceNumber: '',
    remarks: '',
  });

  const [year, setYear] = useState(new Date().getFullYear());
  const [month, setMonth] = useState(new Date().getMonth() + 1);

  const [attModal, setAttModal] = useState(false);
  const [attDate, setAttDate] = useState(todayIso());
  const [attPanId, setAttPanId] = useState('');
  const [attShift, setAttShift] = useState('DAY');
  const [attRows, setAttRows] = useState([]);

  const [allocModal, setAllocModal] = useState(false);
  const [allocForm, setAllocForm] = useState({
    allocationDate: todayIso(),
    employeeId: '',
    saltpanId: '',
    shift: 'DAY',
    taskTitle: '',
    workDescription: '',
  });

  const loadEmployees = useCallback(() => {
    axiosClient.get('/employees?limit=200').then((eRes) => {
      const emps = eRes.data.data || [];
      setEmployees(emps);
      setAttRows(emps.map((emp) => ({
        employeeId: emp.EmployeeId,
        name: emp.Name,
        code: emp.EmployeeCode,
        type: emp.EmploymentType,
        area: emp.AreaLocation || emp.Location || '-',
        wageRate: emp.WageRate,
        selected: false,
        attendanceStatus: 'PRESENT',
        workDescription: '',
      })));
    }).catch(() => {});
  }, []);

  useEffect(() => {
    loadEmployees();
    axiosClient.get('/saltpans?limit=100').then((pRes) => {
      setSaltpans(pRes.data.data || []);
    }).catch(() => {});
  }, [loadEmployees]);

  const loadData = useCallback(() => setRefreshTick((t) => t + 1), []);

  useEffect(() => {
    let active = true;
    const requests = [
      axiosClient.get('/attendance?limit=50'),
      axiosClient.get('/work-allocations?limit=50'),
      axiosClient.get(`/wages/monthly?year=${year}&month=${month}`),
      axiosClient.get(`/attendance/absence-summary?year=${year}&month=${month}`),
      axiosClient.get('/labour/permission-requests?limit=50').catch(() => ({ data: { data: [] } })),
      axiosClient.get('/wages/salary-ledger?limit=30').catch(() => ({ data: { data: null } })),
    ];
    if (!canWrite) {
      requests.push(axiosClient.get('/labour/area-supervisors'));
    }
    Promise.all(requests)
      .then(([aRes, alRes, wRes, abRes, permRes, ledgerRes, supRes]) => {
        if (!active) return;
        setAttendance(aRes.data.data || []);
        setAllocations(alRes.data.data || []);
        setWageSummary(wRes.data.data || { totalWages: 0, employees: [] });
        setAbsenceData(abRes.data.data || { totalAbsences: 0, panSummary: [], records: [] });
        setPermissionRequests(permRes.data.data || []);
        if (ledgerRes.data?.data) setSalaryLedger(ledgerRes.data.data);
        if (supRes) setAreaSupervisors(supRes.data.data || []);
      })
      .catch((err) => {
        if (active) toast.error(getErrorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [year, month, canWrite, refreshTick, toast]);

  const switchTab = (nextTab) => {
    setSearchParams({ tab: nextTab });
  };

  const handleProofPhotoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPhoto(true);
    const fd = new FormData();
    fd.append('photo', file);
    try {
      const up = await axiosClient.post('/pan-operations/upload-photo', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setPermForm((f) => ({ ...f, proofPhotoUrl: up.data?.data?.url || '' }));
      toast.success('Proof photo uploaded');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handlePermissionSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!permForm.proofPhotoUrl) {
      toast.error('Please upload a photo as proof before submitting');
      return;
    }
    setSaving(true);
    try {
      await axiosClient.post('/labour/permission-requests', {
        requestDate: permForm.requestDate,
        saltpanId: permForm.saltpanId ? Number(permForm.saltpanId) : null,
        location: permForm.location || null,
        requestedWorkersCount: Number(permForm.requestedWorkersCount),
        reason: permForm.reason,
        proofPhotoUrl: permForm.proofPhotoUrl,
      });
      toast.success('Permission request submitted and Manager notified');
      setPermModal(false);
      setPermForm({
        requestDate: todayIso(),
        saltpanId: '',
        location: '',
        requestedWorkersCount: '',
        reason: '',
        proofPhotoUrl: '',
      });
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handlePermissionReview = async (row, action) => {
    if (saving) return;
    setSaving(true);
    try {
      await axiosClient.post(`/labour/permission-requests/${row.RequestId}/review`, {
        action,
        managerRemarks: permRemarks[row.RequestId] || '',
      });
      toast.success(`Permission request ${action.toLowerCase()}`);
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSalaryPaymentSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await axiosClient.post('/wages/payments', {
        paymentDate: payForm.paymentDate,
        amountPaid: Number(payForm.amountPaid),
        paymentMethod: payForm.paymentMethod,
        employeeId: payForm.employeeId ? Number(payForm.employeeId) : null,
        saltpanId: payForm.saltpanId ? Number(payForm.saltpanId) : null,
        referenceNumber: payForm.referenceNumber || null,
        remarks: payForm.remarks || null,
      });
      toast.success('Salary payment recorded and pending balance updated');
      setPayModal(false);
      setPayForm({
        paymentDate: todayIso(),
        amountPaid: '',
        paymentMethod: 'BANK_TRANSFER',
        employeeId: '',
        saltpanId: '',
        referenceNumber: '',
        remarks: '',
      });
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleAttendanceSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    const selected = attRows.filter((r) => r.selected);
    if (!selected.length) {
      toast.error('Select at least one employee');
      return;
    }
    setSaving(true);
    try {
      await axiosClient.post('/attendance', {
        attendanceDate: attDate,
        saltpanId: Number(attPanId),
        shift: attShift,
        records: selected.map((r) => ({
          employeeId: r.employeeId,
          attendanceStatus: r.attendanceStatus,
          workDescription: r.workDescription || null,
        })),
      });
      toast.success(`Marked attendance for ${selected.length} worker(s)`);
      setAttModal(false);
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleAllocSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await axiosClient.post('/work-allocations', {
        ...allocForm,
        employeeId: Number(allocForm.employeeId),
        saltpanId: Number(allocForm.saltpanId),
      });
      toast.success('Work allocation saved');
      setAllocModal(false);
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleAddEmployee = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await axiosClient.post('/employees', {
        ...empForm,
        wageRate: Number(empForm.wageRate),
        saltpanId: empForm.saltpanId ? Number(empForm.saltpanId) : null,
        location: empForm.location || null,
      });
      toast.success('Employee added successfully');
      setEmpModal(false);
      setEmpForm({
        employeeCode: '',
        name: '',
        department: 'Saltpan Operations',
        designation: 'Worker',
        employmentType: 'PERMANENT',
        location: '',
        saltpanId: '',
        contactNumber: '',
        wageRate: '',
        joiningDate: todayIso(),
      });
      loadEmployees();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleAbsenceSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await axiosClient.post('/attendance/absence', {
        ...absenceForm,
        saltpanId: Number(absenceForm.saltpanId),
        employeeId: Number(absenceForm.employeeId),
      });
      toast.success('Employee absence updated');
      setAbsenceModal(false);
      setAbsenceForm({ attendanceDate: todayIso(), saltpanId: '', shift: 'DAY', employeeId: '', remarks: '' });
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title={canWrite ? 'Labour Attendance & Work — Entry' : 'Labour & Wages — Review'}
        subtitle={canWrite
          ? 'Record attendance and work allocation for assigned area employees.'
          : 'Manage area-wise employees and review overall labour & wage reports.'}
        actions={
          <div className="flex-gap">
            {canManageEmployees && (
              <button type="button" className="btn btn-primary" onClick={() => setEmpModal(true)}>
                <Plus size={15} /> Add Employee
              </button>
            )}
            {canPaySalary && (
              <button type="button" className="btn btn-teal" onClick={() => setPayModal(true)}>
                <Wallet size={15} /> Record Salary Sent
              </button>
            )}
            {canWrite && (
              <>
                <button type="button" className="btn btn-primary" onClick={() => setPermModal(true)}>
                  <ShieldAlert size={15} /> Request Worker Permission
                </button>
                <button type="button" className="btn btn-outline" onClick={() => setAbsenceModal(true)}>
                  <Plus size={15} /> Update Absence
                </button>
                <button type="button" className="btn btn-outline" onClick={() => setAllocModal(true)}>
                  <Plus size={15} /> Work Allocation
                </button>
                <button type="button" className="btn btn-teal" onClick={() => setAttModal(true)}>
                  <Users size={15} /> Mark Daily Attendance
                </button>
              </>
            )}
          </div>
        }
      />

      <div className="tab-bar">
        <button type="button" className={`tab-btn ${tab === 'attendance' ? 'active' : ''}`} onClick={() => switchTab('attendance')}>Daily Attendance</button>
        <button type="button" className={`tab-btn ${tab === 'permissions' ? 'active' : ''}`} onClick={() => switchTab('permissions')}>
          Worker Permissions ({permissionRequests.filter((p) => p.Status === 'PENDING').length})
        </button>
        <button type="button" className={`tab-btn ${tab === 'absences' ? 'active' : ''}`} onClick={() => switchTab('absences')}>Absences ({absenceData.totalAbsences})</button>
        <button type="button" className={`tab-btn ${tab === 'employees' ? 'active' : ''}`} onClick={() => switchTab('employees')}>Workers (Area-wise)</button>
        {canManageEmployees && (
          <button type="button" className={`tab-btn ${tab === 'supervisors' ? 'active' : ''}`} onClick={() => switchTab('supervisors')}>Area-wise Supervisors</button>
        )}
        <button type="button" className={`tab-btn ${tab === 'allocations' ? 'active' : ''}`} onClick={() => switchTab('allocations')}>Work Allocations</button>
        <button type="button" className={`tab-btn ${tab === 'wages' ? 'active' : ''}`} onClick={() => switchTab('wages')}>Salary &amp; Wage Ledger</button>
      </div>

      {tab === 'permissions' && (
        <div className="card">
          <div className="card-header">
            <span className="card-title">Supervisor Worker Permission Requests (With Photo Proof &amp; Reason)</span>
            {canWrite && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setPermModal(true)}>
                <Plus size={14} /> New Permission Request
              </button>
            )}
          </div>
          <DataTable
            keyField="RequestId"
            loading={loading}
            rows={permissionRequests}
            emptyMessage="No worker permission requests submitted yet."
            columns={[
              { key: 'RequestDate', label: 'Date', render: (r) => formatDate(r.RequestDate) },
              { key: 'RequestedByName', label: 'Supervisor' },
              { key: 'AreaLocation', label: 'Area / Saltpan', render: (r) => `${r.AreaLocation || r.Location || '-'}${r.PanNumber ? ` • ${r.PanNumber}` : ''}` },
              { key: 'RequestedWorkersCount', label: 'Workers Needed', align: 'right', render: (r) => <strong>{r.RequestedWorkersCount}</strong> },
              { key: 'Reason', label: 'Reason' },
              {
                key: 'ProofPhotoUrl',
                label: 'Photo Proof',
                render: (r) => r.ProofPhotoUrl
                  ? <a href={r.ProofPhotoUrl} target="_blank" rel="noreferrer" className="btn btn-outline btn-sm">View Photo</a>
                  : '-',
              },
              { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
              {
                key: 'ManagerRemarks',
                label: 'Manager Remarks',
                render: (r) => canReviewPermissions && r.Status === 'PENDING' ? (
                  <input
                    type="text"
                    className="form-control"
                    style={{ minWidth: 140 }}
                    placeholder="Optional remark"
                    value={permRemarks[r.RequestId] || ''}
                    onChange={(e) => setPermRemarks((m) => ({ ...m, [r.RequestId]: e.target.value }))}
                  />
                ) : (r.ManagerRemarks || '-'),
              },
              ...(canReviewPermissions ? [{
                key: 'actions',
                label: 'Manager Action',
                render: (r) => r.Status === 'PENDING' ? (
                  <div className="flex-gap">
                    <button type="button" className="btn btn-success btn-sm" disabled={saving} onClick={() => handlePermissionReview(r, 'APPROVED')}>
                      <Check size={13} /> Approve
                    </button>
                    <button type="button" className="btn btn-danger btn-sm" disabled={saving} onClick={() => handlePermissionReview(r, 'REJECTED')}>
                      <X size={13} /> Reject
                    </button>
                  </div>
                ) : (r.ReviewedByName || '-'),
              }] : []),
            ]}
          />
        </div>
      )}

      {tab === 'attendance' && (
        <div className="card">
          <DataTable
            keyField="AttendanceId"
            loading={loading}
            rows={attendance}
            columns={[
              { key: 'AttendanceDate', label: 'Date', render: (r) => formatDate(r.AttendanceDate) },
              { key: 'EmployeeCode', label: 'Emp Code' },
              { key: 'EmployeeName', label: 'Employee Name' },
              { key: 'EmploymentType', label: 'Type' },
              { key: 'PanNumber', label: 'Saltpan', render: (r) => `${r.PanNumber}` },
              { key: 'AttendanceStatus', label: 'Status', render: (r) => <StatusBadge status={r.AttendanceStatus} /> },
              { key: 'DailyWageRate', label: 'Rate', align: 'right', render: (r) => formatCurrency(r.DailyWageRate) },
              { key: 'CalculatedWage', label: 'Calculated Wage', align: 'right', render: (r) => <strong>{formatCurrency(r.CalculatedWage)}</strong> },
              { key: 'WorkDescription', label: 'Work Assigned', render: (r) => r.WorkDescription || '-' },
            ]}
          />
        </div>
      )}

      {tab === 'absences' && (
        <div className="space-y-4">
          <div className="card">
            <div className="card-header">
              <span className="card-title">
                {canWrite
                  ? `Absent Employees — Assigned Areas & Pans (${year}-${String(month).padStart(2, '0')})`
                  : `Overall Employee Absences — All Areas & Pans (${year}-${String(month).padStart(2, '0')})`}
                {' '}— Total Absences: {absenceData.totalAbsences}
              </span>
              <div className="flex-gap">
                <select className="form-control" style={{ width: 170 }} value={areaFilter} onChange={(e) => setAreaFilter(e.target.value)}>
                  <option value="">All Areas</option>
                  {[...new Set((absenceData.panSummary || []).map((p) => p.AreaLocation).filter(Boolean))].map((loc) => (
                    <option key={loc} value={loc}>{loc}</option>
                  ))}
                </select>
                <input type="number" className="form-control" style={{ width: 90 }} value={year} onChange={(e) => setYear(Number(e.target.value))} />
                <input type="number" min="1" max="12" className="form-control" style={{ width: 70 }} value={month} onChange={(e) => setMonth(Number(e.target.value))} />
              </div>
            </div>
            <DataTable
              keyField="SaltpanId"
              loading={loading}
              rows={(absenceData.panSummary || []).filter((r) => !areaFilter || r.AreaLocation === areaFilter)}
              columns={[
                { key: 'AreaLocation', label: 'Area / Location' },
                { key: 'PanNumber', label: 'Pan Number', render: (r) => r.PanNumber || '-' },
                { key: 'PanName', label: 'Pan Name', render: (r) => r.PanName || '-' },
                { key: 'DistinctAbsentEmployees', label: 'Absent Employees', align: 'right' },
                { key: 'AbsentCount', label: 'Total Absent Days', align: 'right', render: (r) => <strong>{r.AbsentCount}</strong> },
              ]}
            />
          </div>

          <div className="card">
            <div className="card-header">
              <span className="card-title">Absent Employee Details</span>
            </div>
            <DataTable
              keyField="AttendanceId"
              loading={loading}
              rows={(absenceData.records || []).filter((r) => !areaFilter || r.AreaLocation === areaFilter)}
              columns={[
                { key: 'AttendanceDate', label: 'Date', render: (r) => formatDate(r.AttendanceDate) },
                { key: 'AreaLocation', label: 'Area' },
                { key: 'PanNumber', label: 'Pan', render: (r) => r.PanNumber ? `${r.PanNumber} (${r.PanName})` : '-' },
                { key: 'EmployeeCode', label: 'Emp Code' },
                { key: 'EmployeeName', label: 'Employee Name' },
                { key: 'Designation', label: 'Designation' },
                { key: 'EmploymentType', label: 'Type' },
                { key: 'Remarks', label: 'Remarks', render: (r) => r.Remarks || '-' },
              ]}
            />
          </div>
        </div>
      )}

      {tab === 'supervisors' && canManageEmployees && (
        <div className="card">
          <div className="card-header">
            <span className="card-title">Area-wise Supervisors ({areaSupervisors.filter((s) => !areaFilter || s.AreaLocation === areaFilter).length})</span>
            <select className="form-control" style={{ width: 200 }} value={areaFilter} onChange={(e) => setAreaFilter(e.target.value)}>
              <option value="">All Areas</option>
              {[...new Set(areaSupervisors.map((s) => s.AreaLocation).filter(Boolean))].map((loc) => (
                <option key={loc} value={loc}>{loc}</option>
              ))}
            </select>
          </div>
          <DataTable
            keyField="UserId"
            loading={loading}
            rows={areaSupervisors.filter((s) => !areaFilter || s.AreaLocation === areaFilter)}
            columns={[
              { key: 'AreaLocation', label: 'Area / Location' },
              { key: 'FullName', label: 'Supervisor Name' },
              { key: 'Username', label: 'Username' },
              { key: 'PanNumber', label: 'Assigned Pan', render: (r) => r.PanNumber ? `${r.PanNumber} (${r.PanName})` : 'Not Assigned' },
              { key: 'Email', label: 'Email' },
            ]}
          />
        </div>
      )}

      {tab === 'employees' && (
        <div className="space-y-4">
          {canManageEmployees && (
            <div className="card">
              <div className="card-header">
                <span className="card-title">Area-wise Worker Count Summary</span>
              </div>
              <DataTable
                keyField="AreaLocation"
                loading={loading}
                rows={Object.values(
                  employees.reduce((acc, emp) => {
                    const area = emp.AreaLocation || emp.Location || 'General';
                    if (!acc[area]) acc[area] = { AreaLocation: area, TotalWorkers: 0, Permanent: 0, Contract: 0, Operators: 0 };
                    acc[area].TotalWorkers += 1;
                    if (emp.EmploymentType === 'PERMANENT') acc[area].Permanent += 1;
                    else if (emp.EmploymentType === 'CONTRACT') acc[area].Contract += 1;
                    else acc[area].Operators += 1;
                    return acc;
                  }, {})
                )}
                columns={[
                  { key: 'AreaLocation', label: 'Area / Location' },
                  { key: 'TotalWorkers', label: 'Total Workers', align: 'right' },
                  { key: 'Permanent', label: 'Permanent', align: 'right' },
                  { key: 'Contract', label: 'Contract', align: 'right' },
                  { key: 'Operators', label: 'Operators', align: 'right' },
                ]}
              />
            </div>
          )}
          <div className="card">
          <div className="card-header">
            <span className="card-title">
              {canWrite ? 'Assigned Area Employees' : 'All Area-wise Employees'} ({employees.filter((e) => !areaFilter || (e.AreaLocation || e.Location) === areaFilter).length})
            </span>
            <select className="form-control" style={{ width: 200 }} value={areaFilter} onChange={(e) => setAreaFilter(e.target.value)}>
              <option value="">All Areas</option>
              {[...new Set(employees.map((e) => e.AreaLocation || e.Location).filter(Boolean))].map((loc) => (
                <option key={loc} value={loc}>{loc}</option>
              ))}
            </select>
          </div>
          <DataTable
            keyField="EmployeeId"
            loading={loading}
            rows={employees.filter((e) => !areaFilter || (e.AreaLocation || e.Location) === areaFilter)}
            columns={[
              { key: 'EmployeeCode', label: 'Code' },
              { key: 'Name', label: 'Employee Name' },
              { key: 'AreaLocation', label: 'Area / Location', render: (r) => r.AreaLocation || r.Location || 'General' },
              { key: 'PanNumber', label: 'Assigned Pan', render: (r) => r.PanNumber || '-' },
              { key: 'Department', label: 'Department' },
              { key: 'Designation', label: 'Designation' },
              { key: 'EmploymentType', label: 'Type' },
              { key: 'WageRate', label: 'Daily Wage', align: 'right', render: (r) => formatCurrency(r.WageRate) },
              { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
            ]}
          />
        </div>
        </div>
      )}

      {tab === 'allocations' && (
        <div className="card">
          <DataTable
            keyField="AllocationId"
            loading={loading}
            rows={allocations}
            columns={[
              { key: 'AllocationDate', label: 'Date', render: (r) => formatDate(r.AllocationDate) },
              { key: 'EmployeeName', label: 'Employee', render: (r) => `${r.EmployeeCode} — ${r.EmployeeName}` },
              { key: 'PanNumber', label: 'Saltpan', render: (r) => `${r.PanNumber} (${r.PanName})` },
              { key: 'TaskTitle', label: 'Task' },
              { key: 'WorkDescription', label: 'Description', render: (r) => r.WorkDescription || '-' },
              { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
            ]}
          />
        </div>
      )}

      {tab === 'wages' && (
        <div className="space-y-4">
          <div className="kpi-grid">
            <KpiCard
              icon={Wallet}
              label="Old Pending Balance"
              value={formatCurrency(salaryLedger.summary?.oldBalance)}
              sub={`Opening balance (${formatDate(salaryLedger.summary?.ledgerDate)})`}
              tone="amber"
            />
            <KpiCard
              icon={Users}
              label="Today's Wages Earned"
              value={formatCurrency(salaryLedger.summary?.todayWagesEarned)}
              sub={`Cumulative Wages: ${formatCurrency(salaryLedger.summary?.totalCumulativeWages)}`}
              tone="blue"
            />
            <KpiCard
              icon={Wallet}
              label="Salary Sent (Today)"
              value={formatCurrency(salaryLedger.summary?.todaySalarySent)}
              sub={`Total Sent: ${formatCurrency(salaryLedger.summary?.totalCumulativeSalarySent)}`}
              tone="teal"
            />
            <KpiCard
              icon={Wallet}
              label="New Pending Balance"
              value={formatCurrency(salaryLedger.summary?.newBalance)}
              sub="Auto-updated daily (Old + Earned - Sent)"
              tone="rose"
            />
          </div>

          <div className="card">
            <div className="card-header">
              <span className="card-title">Daily Auto-Updated Salary Ledger (Old Balance → New Balance)</span>
              {canPaySalary && (
                <button type="button" className="btn btn-teal btn-sm" onClick={() => setPayModal(true)}>
                  <Plus size={14} /> Record Salary Sent
                </button>
              )}
            </div>
            <DataTable
              keyField="LedgerId"
              loading={loading}
              rows={salaryLedger.dailyLedger || []}
              emptyMessage="No daily salary ledger snapshots yet."
              columns={[
                { key: 'LedgerDate', label: 'Date', render: (r) => formatDate(r.LedgerDate) },
                { key: 'OldPendingBalance', label: 'Old Balance', align: 'right', render: (r) => formatCurrency(r.OldPendingBalance) },
                { key: 'TodayWagesEarned', label: 'Wages Earned', align: 'right', render: (r) => formatCurrency(r.TodayWagesEarned) },
                { key: 'TodaySalarySent', label: 'Salary Sent', align: 'right', render: (r) => formatCurrency(r.TodaySalarySent) },
                { key: 'NewPendingBalance', label: 'New Balance', align: 'right', render: (r) => <strong>{formatCurrency(r.NewPendingBalance)}</strong> },
                { key: 'UpdatedAt', label: 'Last Auto-Updated', render: (r) => formatDateTime(r.UpdatedAt) },
              ]}
            />
          </div>

          <div className="card">
            <div className="card-header">
              <span className="card-title">Salary Payments Sent History</span>
            </div>
            <DataTable
              keyField="PaymentId"
              loading={loading}
              rows={salaryLedger.payments || []}
              emptyMessage="No salary payments recorded yet."
              columns={[
                { key: 'PaymentDate', label: 'Payment Date', render: (r) => formatDate(r.PaymentDate) },
                { key: 'AmountPaid', label: 'Amount Sent', align: 'right', render: (r) => <strong>{formatCurrency(r.AmountPaid)}</strong> },
                { key: 'PaymentMethod', label: 'Method' },
                { key: 'EmployeeName', label: 'Worker / Scope', render: (r) => r.EmployeeName ? `${r.EmployeeCode} — ${r.EmployeeName}` : (r.Location || 'All Workers Batch') },
                { key: 'ReferenceNumber', label: 'Reference', render: (r) => r.ReferenceNumber || '-' },
                { key: 'PaidByName', label: 'Sent By', render: (r) => r.PaidByName || '-' },
                { key: 'Remarks', label: 'Remarks', render: (r) => r.Remarks || '-' },
              ]}
            />
          </div>

          {!canWrite && (wageSummary.areaSummary || []).length > 0 && (
            <div className="card">
              <div className="card-header">
                <span className="card-title">Overall Area-wise Labour &amp; Wages Report ({year}-{String(month).padStart(2, '0')}) — Grand Total: {formatCurrency(wageSummary.totalWages)}</span>
              </div>
              <DataTable
                keyField="AreaLocation"
                loading={loading}
                rows={wageSummary.areaSummary || []}
                columns={[
                  { key: 'AreaLocation', label: 'Area / Location' },
                  { key: 'WorkerCount', label: 'Workers', align: 'right' },
                  { key: 'FullDaysPresent', label: 'Full Days', align: 'right' },
                  { key: 'HalfDays', label: 'Half Days', align: 'right' },
                  { key: 'DaysAbsent', label: 'Absent', align: 'right' },
                  { key: 'TotalEffectiveDays', label: 'Effective Days', align: 'right', render: (r) => formatNumber(r.TotalEffectiveDays, 1) },
                  { key: 'TotalWageAmount', label: 'Total Wages', align: 'right', render: (r) => <strong>{formatCurrency(r.TotalWageAmount)}</strong> },
                ]}
              />
            </div>
          )}

          <div className="card">
            <div className="card-header">
              <span className="card-title">Employee-wise Monthly Wage Register ({year}-{String(month).padStart(2, '0')}) — Total: {formatCurrency(wageSummary.totalWages)}</span>
              <div className="flex-gap">
                <input type="number" className="form-control" style={{ width: 90 }} value={year} onChange={(e) => setYear(Number(e.target.value))} />
                <input type="number" min="1" max="12" className="form-control" style={{ width: 70 }} value={month} onChange={(e) => setMonth(Number(e.target.value))} />
              </div>
            </div>
            <DataTable
              keyField="EmployeeId"
              loading={loading}
              rows={wageSummary.employees || []}
              columns={[
                { key: 'EmployeeCode', label: 'Code' },
                { key: 'EmployeeName', label: 'Employee Name' },
                { key: 'AreaLocation', label: 'Area', render: (r) => r.AreaLocation || 'Unassigned' },
                { key: 'EmploymentType', label: 'Type' },
                { key: 'FullDaysPresent', label: 'Full Days', align: 'right' },
                { key: 'HalfDays', label: 'Half Days', align: 'right' },
                { key: 'DaysAbsent', label: 'Absent', align: 'right' },
                { key: 'EffectiveDays', label: 'Effective Days', align: 'right', render: (r) => formatNumber(r.EffectiveDays, 1) },
                { key: 'TotalWageAmount', label: 'Total Wage', align: 'right', render: (r) => <strong>{formatCurrency(r.TotalWageAmount)}</strong> },
              ]}
            />
          </div>
        </div>
      )}

      {canManageEmployees && <Modal isOpen={empModal} onClose={() => setEmpModal(false)} title="Add New Employee (Area-wise)">
        <form onSubmit={handleAddEmployee}>
          <div className="form-grid mb-4">
            <div className="form-group">
              <label className="form-label">Employee Code *</label>
              <input className="form-control" required placeholder="e.g. EMP-101" value={empForm.employeeCode} onChange={(e) => setEmpForm({ ...empForm, employeeCode: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Full Name *</label>
              <input className="form-control" required value={empForm.name} onChange={(e) => setEmpForm({ ...empForm, name: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Area / Location *</label>
              <select className="form-control" required value={empForm.location} onChange={(e) => setEmpForm({ ...empForm, location: e.target.value })}>
                <option value="">Select Area</option>
                {[...new Set(saltpans.map((p) => p.Location).filter(Boolean))].map((loc) => (
                  <option key={loc} value={loc}>{loc}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Assigned Saltpan (Optional)</label>
              <select className="form-control" value={empForm.saltpanId} onChange={(e) => setEmpForm({ ...empForm, saltpanId: e.target.value })}>
                <option value="">All Pans in Area</option>
                {saltpans.filter((p) => !empForm.location || p.Location === empForm.location).map((p) => (
                  <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Department *</label>
              <input className="form-control" required value={empForm.department} onChange={(e) => setEmpForm({ ...empForm, department: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Designation *</label>
              <input className="form-control" required value={empForm.designation} onChange={(e) => setEmpForm({ ...empForm, designation: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Employment Type *</label>
              <select className="form-control" value={empForm.employmentType} onChange={(e) => setEmpForm({ ...empForm, employmentType: e.target.value })}>
                <option value="PERMANENT">Permanent</option>
                <option value="CONTRACT">Contract</option>
                <option value="OPERATOR">Machinery Operator</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Daily Wage Rate (₹) *</label>
              <input type="number" min="0" step="0.01" className="form-control" required value={empForm.wageRate} onChange={(e) => setEmpForm({ ...empForm, wageRate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Contact Number</label>
              <input className="form-control" value={empForm.contactNumber} onChange={(e) => setEmpForm({ ...empForm, contactNumber: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Joining Date *</label>
              <input type="date" className="form-control" required value={empForm.joiningDate} onChange={(e) => setEmpForm({ ...empForm, joiningDate: e.target.value })} />
            </div>
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setEmpModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving...' : 'Save Employee'}</button>
          </div>
        </form>
      </Modal>}

      {canWrite && <Modal isOpen={attModal} onClose={() => setAttModal(false)} title="Mark Daily Labour Attendance">
        <form onSubmit={handleAttendanceSubmit}>
          <div className="form-grid mb-4">
            <div className="form-group">
              <label className="form-label">Date *</label>
              <input type="date" className="form-control" required value={attDate} onChange={(e) => setAttDate(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label">Saltpan *</label>
              <select className="form-control" required value={attPanId} onChange={(e) => setAttPanId(e.target.value)}>
                <option value="">Select Saltpan</option>
                {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Shift</label>
              <select className="form-control" value={attShift} onChange={(e) => setAttShift(e.target.value)}>
                <option value="DAY">Day</option>
                <option value="MORNING">Morning</option>
                <option value="EVENING">Evening</option>
                <option value="NIGHT">Night</option>
              </select>
            </div>
          </div>

          <div className="table-wrap" style={{ maxHeight: 340, overflowY: 'auto' }}>
            <table className="erp-table">
              <thead>
                <tr>
                  <th>Mark</th>
                  <th>Employee</th>
                  <th>Type / Rate</th>
                  <th>Status</th>
                  <th>Work Description</th>
                </tr>
              </thead>
              <tbody>
                {attRows.map((row, idx) => (
                  <tr key={row.employeeId}>
                    <td>
                      <input
                        type="checkbox"
                        checked={row.selected}
                        onChange={(e) => {
                          const copy = [...attRows];
                          copy[idx].selected = e.target.checked;
                          setAttRows(copy);
                        }}
                      />
                    </td>
                    <td>{row.code} — {row.name}</td>
                    <td>{row.type} ({formatCurrency(row.wageRate)})</td>
                    <td>
                      <select
                        className="form-control"
                        value={row.attendanceStatus}
                        onChange={(e) => {
                          const copy = [...attRows];
                          copy[idx].attendanceStatus = e.target.value;
                          copy[idx].selected = true;
                          setAttRows(copy);
                        }}
                      >
                        <option value="PRESENT">Present (1.0x)</option>
                        <option value="HALF_DAY">Half Day (0.5x)</option>
                        <option value="ABSENT">Absent (0x)</option>
                      </select>
                    </td>
                    <td>
                      <input
                        className="form-control"
                        placeholder="Task..."
                        value={row.workDescription}
                        onChange={(e) => {
                          const copy = [...attRows];
                          copy[idx].workDescription = e.target.value;
                          setAttRows(copy);
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setAttModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-teal" disabled={saving}>{saving ? 'Saving...' : 'Save Attendance'}</button>
          </div>
        </form>
      </Modal>}

      {canWrite && <Modal isOpen={absenceModal} onClose={() => setAbsenceModal(false)} title="Update Employee Absence (Supervisor)" narrow>
        <form onSubmit={handleAbsenceSubmit}>
          <div className="form-group mb-3">
            <label className="form-label">Date *</label>
            <input type="date" className="form-control" required value={absenceForm.attendanceDate} onChange={(e) => setAbsenceForm({ ...absenceForm, attendanceDate: e.target.value })} />
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Assigned Saltpan *</label>
            <select className="form-control" required value={absenceForm.saltpanId} onChange={(e) => setAbsenceForm({ ...absenceForm, saltpanId: e.target.value })}>
              <option value="">Select Saltpan</option>
              {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
            </select>
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Absent Employee *</label>
            <select className="form-control" required value={absenceForm.employeeId} onChange={(e) => setAbsenceForm({ ...absenceForm, employeeId: e.target.value })}>
              <option value="">Select Employee</option>
              {employees.map((em) => <option key={em.EmployeeId} value={em.EmployeeId}>{em.EmployeeCode} — {em.Name} ({em.AreaLocation || em.Location || 'General'})</option>)}
            </select>
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Shift</label>
            <select className="form-control" value={absenceForm.shift} onChange={(e) => setAbsenceForm({ ...absenceForm, shift: e.target.value })}>
              <option value="DAY">Day</option>
              <option value="MORNING">Morning</option>
              <option value="EVENING">Evening</option>
              <option value="NIGHT">Night</option>
            </select>
          </div>
          <div className="form-group mb-4">
            <label className="form-label">Absence Reason / Remarks *</label>
            <textarea rows={2} className="form-control" required placeholder="Reason for absence..." value={absenceForm.remarks} onChange={(e) => setAbsenceForm({ ...absenceForm, remarks: e.target.value })} />
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setAbsenceModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving...' : 'Save Absence'}</button>
          </div>
        </form>
      </Modal>}

      {canWrite && <Modal isOpen={allocModal} onClose={() => setAllocModal(false)} title="Assign Work Allocation" narrow>
        <form onSubmit={handleAllocSubmit}>
          <div className="form-group mb-3">
            <label className="form-label">Date *</label>
            <input type="date" className="form-control" required value={allocForm.allocationDate} onChange={(e) => setAllocForm({ ...allocForm, allocationDate: e.target.value })} />
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Employee *</label>
            <select className="form-control" required value={allocForm.employeeId} onChange={(e) => setAllocForm({ ...allocForm, employeeId: e.target.value })}>
              <option value="">Select Employee</option>
              {employees.map((em) => <option key={em.EmployeeId} value={em.EmployeeId}>{em.EmployeeCode} — {em.Name}</option>)}
            </select>
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Saltpan *</label>
            <select className="form-control" required value={allocForm.saltpanId} onChange={(e) => setAllocForm({ ...allocForm, saltpanId: e.target.value })}>
              <option value="">Select Saltpan</option>
              {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
            </select>
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Task Title *</label>
            <input className="form-control" required value={allocForm.taskTitle} onChange={(e) => setAllocForm({ ...allocForm, taskTitle: e.target.value })} />
          </div>
          <div className="form-group mb-4">
            <label className="form-label">Work Description</label>
            <textarea rows={2} className="form-control" value={allocForm.workDescription} onChange={(e) => setAllocForm({ ...allocForm, workDescription: e.target.value })} />
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setAllocModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving...' : 'Save Allocation'}</button>
          </div>
        </form>
      </Modal>}

      {canWrite && <Modal isOpen={permModal} onClose={() => setPermModal(false)} title="Request Worker Permission (Manager Approval)" narrow>
        <form onSubmit={handlePermissionSubmit}>
          <div className="form-group mb-3">
            <label className="form-label">Date *</label>
            <input type="date" className="form-control" required value={permForm.requestDate} onChange={(e) => setPermForm({ ...permForm, requestDate: e.target.value })} />
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Saltpan (Optional)</label>
            <select
              className="form-control"
              value={permForm.saltpanId}
              onChange={(e) => {
                const pan = saltpans.find((p) => String(p.SaltpanId) === e.target.value);
                setPermForm({ ...permForm, saltpanId: e.target.value, location: pan?.Location || permForm.location });
              }}
            >
              <option value="">All / Area-level</option>
              {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
            </select>
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Area / Location</label>
            <input className="form-control" placeholder="Area name" value={permForm.location} onChange={(e) => setPermForm({ ...permForm, location: e.target.value })} />
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Number of Workers Needed *</label>
            <input type="number" min="1" className="form-control" required placeholder="e.g. 50" value={permForm.requestedWorkersCount} onChange={(e) => setPermForm({ ...permForm, requestedWorkersCount: e.target.value })} />
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Reason for Permission *</label>
            <textarea rows={3} className="form-control" required placeholder="Explain why extra workers are needed..." value={permForm.reason} onChange={(e) => setPermForm({ ...permForm, reason: e.target.value })} />
          </div>
          <div className="form-group mb-4">
            <label className="form-label">Site Photo Proof *</label>
            <input type="file" accept="image/*" className="form-control" onChange={handleProofPhotoUpload} disabled={uploadingPhoto} />
            {uploadingPhoto && <div className="text-muted text-sm mt-1">Uploading photo...</div>}
            {permForm.proofPhotoUrl && (
              <div className="mt-2">
                <img src={permForm.proofPhotoUrl} alt="Proof preview" style={{ maxHeight: 120, borderRadius: 8, border: '1px solid var(--border)' }} />
              </div>
            )}
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setPermModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving || uploadingPhoto}>
              {saving ? 'Submitting...' : 'Submit Permission Request'}
            </button>
          </div>
        </form>
      </Modal>}

      {canPaySalary && <Modal isOpen={payModal} onClose={() => setPayModal(false)} title="Record Salary Payment Sent" narrow>
        <form onSubmit={handleSalaryPaymentSubmit}>
          <div className="form-group mb-3">
            <label className="form-label">Payment Date *</label>
            <input type="date" className="form-control" required value={payForm.paymentDate} onChange={(e) => setPayForm({ ...payForm, paymentDate: e.target.value })} />
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Amount Sent (₹) *</label>
            <input type="number" min="0.01" step="0.01" className="form-control" required placeholder="e.g. 25000" value={payForm.amountPaid} onChange={(e) => setPayForm({ ...payForm, amountPaid: e.target.value })} />
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Payment Method</label>
            <select className="form-control" value={payForm.paymentMethod} onChange={(e) => setPayForm({ ...payForm, paymentMethod: e.target.value })}>
              <option value="BANK_TRANSFER">Bank Transfer</option>
              <option value="CASH">Cash</option>
              <option value="UPI">UPI</option>
              <option value="CHEQUE">Cheque</option>
            </select>
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Worker (Optional — leave blank for batch payout)</label>
            <select className="form-control" value={payForm.employeeId} onChange={(e) => setPayForm({ ...payForm, employeeId: e.target.value })}>
              <option value="">All Workers / Batch Salary Sent</option>
              {employees.map((em) => <option key={em.EmployeeId} value={em.EmployeeId}>{em.EmployeeCode} — {em.Name}</option>)}
            </select>
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Reference Number</label>
            <input className="form-control" placeholder="UTR / Voucher #" value={payForm.referenceNumber} onChange={(e) => setPayForm({ ...payForm, referenceNumber: e.target.value })} />
          </div>
          <div className="form-group mb-4">
            <label className="form-label">Remarks</label>
            <textarea rows={2} className="form-control" value={payForm.remarks} onChange={(e) => setPayForm({ ...payForm, remarks: e.target.value })} />
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setPayModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-teal" disabled={saving}>{saving ? 'Recording...' : 'Record Salary Sent'}</button>
          </div>
        </form>
      </Modal>}
    </div>
  );
}
