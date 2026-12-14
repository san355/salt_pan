import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity, AlertTriangle, ArrowRight, CheckCircle2, Factory,
  FileBarChart, IndianRupee, Layers, Plus, Settings2, Users, Wrench,
} from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import KpiCard from '../components/KpiCard';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import DashboardAreaPlotSection from '../components/DashboardAreaPlotSection';
import { formatCurrency, formatDate, formatNumber, monthStartIso, todayIso } from '../utils/formatters';
import { formatPanLabel } from '../utils/panDisplay';

export default function MdDashboard() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const areaSectionRef = useRef(null);
  const [filters] = useState({
    startDate: monthStartIso(),
    endDate: todayIso(),
  });
  const [refreshTick, setRefreshTick] = useState(0);
  const [saltpans, setSaltpans] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loadInCost, setLoadInCost] = useState('10000');
  const [loadOutCost, setLoadOutCost] = useState('10000');
  const [areaModal, setAreaModal] = useState(false);
  const [acresModal, setAcresModal] = useState(false);
  const [newArea, setNewArea] = useState({ areaName: '', acres: '10' });
  const [addAcresForm, setAddAcresForm] = useState({ saltpanId: '', acres: '' });

  useEffect(() => {
    axiosClient.get('/saltpans?limit=100')
      .then((pRes) => {
        setSaltpans(pRes.data.data || []);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([key, val]) => {
      if (val) params.set(key, val);
    });

    axiosClient
      .get(`/dashboard/md?${params.toString()}`)
      .then((res) => {
        if (!active) return;
        const payload = res.data.data;
        setData(payload);
        setError('');
        if (payload?.kpis) {
          setLoadInCost(String(payload.kpis.LoadInCostPerMT ?? 10000));
          setLoadOutCost(String(payload.kpis.LoadOutCostPerMT ?? 10000));
        }
      })
      .catch((err) => {
        if (active) setError(getErrorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [filters, refreshTick]);

  const reloadDashboard = () => {
    setLoading(true);
    setRefreshTick((n) => n + 1);
  };

  const k = data?.kpis || {};
  const c = data?.charts || {};
  const t = data?.tables || {};

  return (
    <div>
      {/* ── Top Executive Actions ── */}
        <div className="flex-gap" style={{ flexWrap: 'wrap', justifyContent: 'flex-end', marginBottom: 14 }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setAreaModal(true)}>
            <Plus size={14} /> Add Area
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setAcresModal(true)}>
            <Plus size={14} /> Add Acres
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate('/exceptions')}>
            <AlertTriangle size={14} /> Exceptions
          </button>
          <button type="button" className="btn btn-teal btn-sm" onClick={() => navigate('/reports')}>
            <FileBarChart size={14} /> Reports
          </button>
        </div>

      {error && <div className="alert-banner danger">{error}</div>}
      {loading && !data ? (
        <div className="state-box">Loading SBM Executive Dashboard metrics...</div>
      ) : (
        <>
          {/* ── 1. Operations & Saltpan Production Summary ── */}
          <div className="md-section-header">
            <div>
              <div className="md-section-title"><Layers size={16} /> Operations &amp; Saltpan Production</div>
            </div>
          </div>

          <div className="kpi-grid">
            <KpiCard label="Total Areas / Total Acres" value={`${k.TotalAreas ?? 0} Areas · ${formatNumber(k.TotalAcres, 2)} Ac`} icon={Layers} variant="navy" onClick={() => navigate('/pan-data')} />
            <KpiCard label="Patthy (Total / Active / Inactive)" value={`${k.TotalPatthy ?? 0} (${k.ActivePatthy ?? 0} / ${k.InactivePatthy ?? 0})`} icon={Layers} onClick={() => navigate('/pan-data')} />
            <KpiCard label="Theppam (Total / Active / Inactive)" value={`${k.TotalTheppam ?? 0} (${k.ActiveTheppam ?? 0} / ${k.InactiveTheppam ?? 0})`} icon={Layers} onClick={() => navigate('/pan-data')} />
            <KpiCard label="Total Salt Production" value={`${formatNumber(k.TotalSaltProductionMT, 2)} MT`} meta={`Avg ${formatNumber(k.AvgProductionPerAcre, 2)} MT/Acre`} icon={Factory} variant="teal" onClick={() => navigate('/salt-production')} />
            <KpiCard label="Active vs Inactive Pan Prod." value={`${formatNumber(k.ActivePanProductionMT, 2)} / ${formatNumber(k.InactivePanProductionMT, 2)} MT`} icon={Factory} onClick={() => navigate('/salt-production')} />
            <KpiCard label="Workers Present / Pending Approvals" value={`${k.WorkersPresentToday ?? 0} / ${k.PendingApprovals ?? 0}`} icon={Users} variant={(k.PendingApprovals ?? 0) > 0 ? 'warning' : 'teal'} onClick={() => navigate((k.PendingApprovals ?? 0) > 0 ? '/approvals' : '/labour')} />
          </div>

          <DashboardAreaPlotSection
            ref={areaSectionRef}
            startDate={filters.startDate}
            endDate={filters.endDate}
          />

          {/* ── 2. Machinery Status & Repairs Overview ── */}
          <div className="md-section-header">
            <div>
              <div className="md-section-title"><Wrench size={16} /> Machinery Status</div>
            </div>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate('/machinery')}>
              Open Machinery Page <ArrowRight size={13} />
            </button>
          </div>

          <div className="kpi-grid">
            <KpiCard
              label="Total Number of Machines"
              value={formatNumber(k.TotalMachines, 0)}
              meta={`${k.TotalMachineTypes ?? 0} machine type(s)`}
              icon={Settings2}
              variant="navy"
              onClick={() => navigate('/machinery')}
            />
            <KpiCard
              label="Machines Working"
              value={formatNumber(k.WorkingMachines, 0)}
              meta={`Not in use: ${formatNumber(k.NotInUseMachines, 0)}`}
              icon={CheckCircle2}
              variant="teal"
              onClick={() => navigate('/machinery')}
            />
            <KpiCard
              label="Given to be Repaired"
              value={formatNumber(k.RepairMachines, 0)}
              meta={`Repair Cost: ${formatCurrency(k.TotalMachineRepairCost)}`}
              icon={Wrench}
              variant={(k.RepairMachines ?? 0) > 0 ? 'warning' : 'navy'}
              onClick={() => navigate('/machinery')}
            />
            <KpiCard
              label="Not Working / With Issue"
              value={formatNumber(k.IssueNotWorkingMachines, 0)}
              meta={(k.IssueNotWorkingMachines ?? 0) > 0 ? 'Requires attention' : 'All clear'}
              icon={AlertTriangle}
              variant={(k.IssueNotWorkingMachines ?? 0) > 0 ? 'danger' : 'teal'}
              onClick={() => navigate('/machinery')}
            />
          </div>

          {/* ── 3. Financials, Loads & MD Cost ── */}
          <div className="md-section-header">
            <div>
              <div className="md-section-title"><IndianRupee size={16} /> Financials, Loads &amp; Stock</div>
            </div>
          </div>

          <div className="kpi-grid">
            <KpiCard label="Incoming Loads (Load In)" value={`${k.IncomingLoads ?? 0} · ${formatNumber(k.IncomingQtyMT, 2)} MT`} meta={`MD Cost: ${formatCurrency(k.IncomingCost)}`} icon={Activity} onClick={() => navigate('/inventory')} />
            <KpiCard label="Outgoing Loads (Load Out)" value={`${k.OutgoingLoads ?? 0} · ${formatNumber(k.OutgoingQtyMT, 2)} MT`} meta={`MD Cost: ${formatCurrency(k.OutgoingCost)}`} icon={Activity} onClick={() => navigate('/dispatch')} />
            <KpiCard label="Total MD Cost" value={formatCurrency(k.TotalMDCost)} meta="Load In + Load Out MD Cost" icon={IndianRupee} variant="navy" onClick={() => navigate('/expenses')} />
            <KpiCard label="Production Value & Stock" value={formatCurrency(k.ProductionValue)} meta={`Closing Salt Stock: ${formatNumber(k.TotalSaltStockMT, 2)} MT`} icon={IndianRupee} onClick={() => navigate('/inventory')} />
            <KpiCard label="Sales / Overall Revenue" value={formatCurrency(k.OverallRevenue)} meta={`Operating Expenses: ${formatCurrency(k.OperatingExpenses)}`} icon={IndianRupee} onClick={() => navigate('/expenses')} />
            <KpiCard label="Net Profit / Loss" value={formatCurrency(k.NetProfitLoss)} variant={(k.NetProfitLoss ?? 0) >= 0 ? 'teal' : 'danger'} icon={IndianRupee} onClick={() => navigate('/expenses')} />
          </div>

          {/* MD Cost Configuration */}
          <div className="card mb-4" style={{ padding: 16 }}>
            <div className="flex-gap" style={{ justifyContent: 'space-between', flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>MD Cost Configuration (₹ per MT Unit)</div>
              </div>
              <div className="flex-gap" style={{ alignItems: 'flex-end' }}>
                <div className="form-group">
                  <label className="form-label">Load In Cost (₹/MT)</label>
                  <input type="number" min="0" step="100" className="form-control" style={{ width: 150 }} value={loadInCost} onChange={(e) => setLoadInCost(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label">Load Out Cost (₹/MT)</label>
                  <input type="number" min="0" step="100" className="form-control" style={{ width: 150 }} value={loadOutCost} onChange={(e) => setLoadOutCost(e.target.value)} />
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={async () => {
                    try {
                      await axiosClient.post('/dashboard/md/config', { loadInCostPerMT: Number(loadInCost), loadOutCostPerMT: Number(loadOutCost) });
                      toast.success('MD Load In / Load Out cost updated');
                      reloadDashboard();
                    } catch (err) {
                      toast.error(getErrorMessage(err));
                    }
                  }}
                >
                  Save MD Cost
                </button>
              </div>
            </div>
          </div>

          {/* ── 4. Production Analytics & Area Breakdowns ── */}
          <div className="md-section-header">
            <div>
              <div className="md-section-title"><Factory size={16} /> Production Analytics &amp; Area Breakdowns</div>
            </div>
          </div>

          <div className="grid-2 mb-4">
            <div className="card" style={{ cursor: 'pointer' }} onClick={() => navigate('/salt-production')}>
              <div className="card-header"><span className="card-title">Monthly Salt Production Analytics (MT)</span></div>
              <div className="card-body chart-box">
                <ResponsiveContainer>
                  <BarChart data={c.monthlyComparison || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="MonthKey" />
                    <YAxis />
                    <Tooltip />
                    <Bar dataKey="SaltMT" name="Monthly Salt (MT)" fill="#0f2942" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card" style={{ cursor: 'pointer' }} onClick={() => navigate('/salt-production')}>
              <div className="card-header"><span className="card-title">Yearly Salt Production Analytics (MT)</span></div>
              <div className="card-body chart-box">
                <ResponsiveContainer>
                  <BarChart data={c.yearlyProduction || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="YearNum" />
                    <YAxis />
                    <Tooltip />
                    <Bar dataKey="SaltMT" name="Yearly Salt (MT)" fill="#0d6e6e" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="grid-2 mb-4">
            <div className="card">
              <div className="card-header">
                <span className="card-title">Area-wise &amp; Acre-wise Salt Production</span>
                <span style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>Click Area for BI Chart &amp; Plots</span>
              </div>
              <DataTable
                rows={t.areaWiseProduction || []}
                emptyMessage="No area production recorded."
                columns={[
                  {
                    key: 'AreaLocation',
                    label: 'Area',
                    render: (r) => (
                      <button
                        type="button"
                        className="dash-link-btn"
                        onClick={() => areaSectionRef.current?.openArea(r.AreaLocation)}
                      >
                        {r.AreaLocation}
                      </button>
                    ),
                  },
                  { key: 'AreaAcres', label: 'Acres', align: 'right', render: (r) => formatNumber(r.AreaAcres, 2) },
                  { key: 'SaltMT', label: 'Salt (MT)', align: 'right', render: (r) => formatNumber(r.SaltMT, 2) },
                  { key: 'ProductionPerAcre', label: 'Avg MT / Acre', align: 'right', render: (r) => formatNumber(r.ProductionPerAcre, 2) },
                ]}
              />
            </div>

            <div className="card">
              <div className="card-header">
                <span className="card-title">Section-wise (Plot-wise) Production</span>
                <span style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>Click Plot for Production Details</span>
              </div>
              <DataTable
                rows={t.sectionWiseProduction || []}
                emptyMessage="No section production recorded."
                columns={[
                  {
                    key: 'AreaLocation',
                    label: 'Area',
                    render: (r) => (
                      <button
                        type="button"
                        className="dash-link-btn"
                        onClick={() => areaSectionRef.current?.openArea(r.AreaLocation)}
                      >
                        {r.AreaLocation}
                      </button>
                    ),
                  },
                  {
                    key: 'SectionName',
                    label: 'Section / Plot',
                    render: (r) => (
                      <button
                        type="button"
                        className="dash-link-btn"
                        onClick={() => areaSectionRef.current?.openPlot(r.AreaLocation, r.SectionName)}
                      >
                        {r.SectionName}
                      </button>
                    ),
                  },
                  { key: 'AreaAcres', label: 'Acres', align: 'right', render: (r) => formatNumber(r.AreaAcres, 2) },
                  { key: 'SaltMT', label: 'Salt (MT)', align: 'right', render: (r) => formatNumber(r.SaltMT, 2) },
                ]}
              />
            </div>
          </div>

          <div className="grid-2 mb-4">
            <div className="card" style={{ cursor: 'pointer' }} onClick={() => navigate('/reports')}>
              <div className="card-header"><span className="card-title">Recent Daily Reports</span></div>
              <DataTable
                keyField="DailyEntryId"
                rows={t.recentDailyReports || []}
                emptyMessage="No daily reports in selected date range."
                columns={[
                  { key: 'EntryDate', label: 'Date', render: (r) => formatDate(r.EntryDate) },
                  { key: 'PanNumber', label: 'Saltpan' },
                  { key: 'SupervisorName', label: 'Supervisor' },
                  { key: 'SaltProductionMT', label: 'Salt (MT)', align: 'right', render: (r) => formatNumber(r.SaltProductionMT, 2) },
                  { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
                ]}
              />
            </div>

            <div className="card" style={{ cursor: 'pointer' }} onClick={() => navigate('/approvals')}>
              <div className="card-header"><span className="card-title">Pending Approvals &amp; Exceptions</span></div>
              <DataTable
                keyField="ApprovalId"
                rows={t.pendingApprovals || []}
                emptyMessage="No pending approvals."
                columns={[
                  { key: 'ModuleName', label: 'Module' },
                  { key: 'PanNumber', label: 'Saltpan', render: (r) => r.PanNumber || '-' },
                  { key: 'SubmittedByName', label: 'Submitted By' },
                  { key: 'CurrentStatus', label: 'Status', render: (r) => <StatusBadge status={r.CurrentStatus} /> },
                ]}
              />
            </div>
          </div>
        </>
      )}

      <Modal isOpen={areaModal} onClose={() => setAreaModal(false)} title="Add New Area (MD)" narrow>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await axiosClient.post('/dashboard/md/add-area', { areaName: newArea.areaName, acres: Number(newArea.acres) });
              toast.success('Area added');
              setAreaModal(false);
              setNewArea({ areaName: '', acres: '10' });
              reloadDashboard();
            } catch (err) {
              toast.error(getErrorMessage(err));
            }
          }}
        >
          <div className="form-group mb-3">
            <label className="form-label">Area Name *</label>
            <input className="form-control" required placeholder="e.g. TSM-1" value={newArea.areaName} onChange={(e) => setNewArea({ ...newArea, areaName: e.target.value })} />
          </div>
          <div className="form-group mb-4">
            <label className="form-label">Initial Acres *</label>
            <input type="number" step="0.01" min="0.1" className="form-control" required value={newArea.acres} onChange={(e) => setNewArea({ ...newArea, acres: e.target.value })} />
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setAreaModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Area</button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={acresModal} onClose={() => setAcresModal(false)} title="Add Acres to Area / Saltpan (MD)" narrow>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await axiosClient.post('/dashboard/md/add-acres', { saltpanId: Number(addAcresForm.saltpanId), acres: Number(addAcresForm.acres) });
              toast.success('Acres added');
              setAcresModal(false);
              setAddAcresForm({ saltpanId: '', acres: '' });
              reloadDashboard();
            } catch (err) {
              toast.error(getErrorMessage(err));
            }
          }}
        >
          <div className="form-group mb-3">
            <label className="form-label">Select Area / Saltpan *</label>
            <select className="form-control" required value={addAcresForm.saltpanId} onChange={(e) => setAddAcresForm({ ...addAcresForm, saltpanId: e.target.value })}>
              <option value="">Select Area / Pan</option>
              {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
            </select>
          </div>
          <div className="form-group mb-4">
            <label className="form-label">Acres to Add *</label>
            <input type="number" step="0.01" min="0.1" className="form-control" required value={addAcresForm.acres} onChange={(e) => setAddAcresForm({ ...addAcresForm, acres: e.target.value })} />
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setAcresModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-teal">Add Acres</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
