import { useCallback, useEffect, useState } from 'react';
import { Plus, Users } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatCurrency, formatDate, formatNumber, todayIso } from '../utils/formatters';
import { formatPanLabel } from '../utils/panDisplay';

export default function LabourPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const canWrite = user?.role === 'SUPERVISOR';
  const [tab, setTab] = useState('attendance');
  const [attendance, setAttendance] = useState([]);
  const [allocations, setAllocations] = useState([]);
  const [wageSummary, setWageSummary] = useState({ totalWages: 0, employees: [] });
  const [employees, setEmployees] = useState([]);
  const [saltpans, setSaltpans] = useState([]);
  const [loading, setLoading] = useState(true);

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

  useEffect(() => {
    Promise.all([
      axiosClient.get('/employees?limit=200'),
      axiosClient.get('/saltpans?limit=100'),
    ]).then(([eRes, pRes]) => {
      const emps = eRes.data.data || [];
      setEmployees(emps);
      setSaltpans(pRes.data.data || []);
      setAttRows(emps.map((emp) => ({
        employeeId: emp.EmployeeId,
        name: emp.Name,
        code: emp.EmployeeCode,
        type: emp.EmploymentType,
        wageRate: emp.WageRate,
        selected: false,
        attendanceStatus: 'PRESENT',
        workDescription: '',
      })));
    }).catch(() => {});
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [aRes, alRes, wRes] = await Promise.all([
        axiosClient.get('/attendance?limit=50'),
        axiosClient.get('/work-allocations?limit=50'),
        axiosClient.get(`/wages/monthly?year=${year}&month=${month}`),
      ]);
      setAttendance(aRes.data.data || []);
      setAllocations(alRes.data.data || []);
      setWageSummary(wRes.data.data || { totalWages: 0, employees: [] });
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [year, month, toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const handleAttendanceSubmit = async (e) => {
    e.preventDefault();
    const selected = attRows.filter((r) => r.selected);
    if (!selected.length) {
      toast.error('Select at least one employee');
      return;
    }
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
    }
  };

  const handleAllocSubmit = async (e) => {
    e.preventDefault();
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
    }
  };

  return (
    <div>
      <PageHeader
        title={canWrite ? 'Labour Attendance & Work — Entry' : 'Labour & Wages — Review'}
        subtitle={canWrite
          ? 'Record attendance and work allocation for assigned pans.'
          : 'Read-only attendance, work allocation, and wage summaries.'}
        actions={canWrite && (
          <>
            <button type="button" className="btn btn-outline" onClick={() => setAllocModal(true)}>
              <Plus size={15} /> Work Allocation
            </button>
            <button type="button" className="btn btn-teal" onClick={() => setAttModal(true)}>
              <Users size={15} /> Mark Daily Attendance
            </button>
          </>
        )}
      />

      <div className="tab-bar">
        <button type="button" className={`tab-btn ${tab === 'attendance' ? 'active' : ''}`} onClick={() => setTab('attendance')}>Daily Attendance</button>
        <button type="button" className={`tab-btn ${tab === 'allocations' ? 'active' : ''}`} onClick={() => setTab('allocations')}>Work Allocations</button>
        <button type="button" className={`tab-btn ${tab === 'wages' ? 'active' : ''}`} onClick={() => setTab('wages')}>Monthly Wage Report</button>
      </div>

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
        <div className="card">
          <div className="card-header">
            <span className="card-title">Monthly Wage Register ({year}-{String(month).padStart(2, '0')}) — Total: {formatCurrency(wageSummary.totalWages)}</span>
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
              { key: 'EmploymentType', label: 'Type' },
              { key: 'FullDaysPresent', label: 'Full Days', align: 'right' },
              { key: 'HalfDays', label: 'Half Days', align: 'right' },
              { key: 'DaysAbsent', label: 'Absent', align: 'right' },
              { key: 'EffectiveDays', label: 'Effective Days', align: 'right', render: (r) => formatNumber(r.EffectiveDays, 1) },
              { key: 'TotalWageAmount', label: 'Total Wage', align: 'right', render: (r) => <strong>{formatCurrency(r.TotalWageAmount)}</strong> },
            ]}
          />
        </div>
      )}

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
            <button type="submit" className="btn btn-teal">Save Attendance</button>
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
            <button type="submit" className="btn btn-primary">Save Allocation</button>
          </div>
        </form>
      </Modal>}
    </div>
  );
}
