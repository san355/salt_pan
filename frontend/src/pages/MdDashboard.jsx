import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { Activity, Factory, IndianRupee, Layers, Plus, Users } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import KpiCard from '../components/KpiCard';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import Modal from '../components/Modal';
import { formatCurrency, formatNumber, monthStartIso, todayIso } from '../utils/formatters';
import { formatPanLabel } from '../utils/panDisplay';
import sbmLogo from '../assets/logo.png';

export default function MdDashboard() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [filters, setFilters] = useState({
    startDate: monthStartIso(),
    endDate: todayIso(),
    saltpanId: '',
    productId: '',
    supervisorId: '',
    status: '',
  });
  const [masters, setMasters] = useState({ saltpans: [], products: [], supervisors: [] });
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
    Promise.all([
      axiosClient.get('/saltpans?limit=100'),
      axiosClient.get('/products?limit=50'),
      axiosClient.get('/users?role=SUPERVISOR&limit=50'),
    ]).then(([pRes, prRes, uRes]) => {
      setMasters({
        saltpans: pRes.data.data || [],
        products: prRes.data.data || [],
        supervisors: uRes.data.data || [],
      });
    }).catch(() => {});
  }, []);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      Object.entries(filters).forEach(([k, v]) => {
        if (v) params.set(k, v);
      });
      const res = await axiosClient.get(`/dashboard/md?${params.toString()}`);
      setData(res.data.data);
      if (res.data.data?.kpis) {
        setLoadInCost(String(res.data.data.kpis.LoadInCostPerMT ?? 10000));
        setLoadOutCost(String(res.data.data.kpis.LoadOutCostPerMT ?? 10000));
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const k = data?.kpis || {};
  const c = data?.charts || {};
  const t = data?.tables || {};

  return (
    <div>
      {/* ── Compact inline logo banner ── */}
      <div className="dashboard-logo-banner">
        <div className="dashboard-logo-banner-left">
          <img src={sbmLogo} alt="SBM Group of Companies" className="dashboard-logo" />
          <div className="dashboard-logo-info">
            <span className="dashboard-logo-title">SBM SALTPAN ERP</span>
            <span className="dashboard-logo-tagline">MD Executive Dashboard</span>
          </div>
        </div>
        <span className="dashboard-logo-date">{filters.startDate} — {filters.endDate}</span>
      </div>

      <PageHeader
        title="Managing Director — Executive Dashboard"
        subtitle="Consolidated SBM Group Saltpan Operations, Production, Stock & Financial Overview"
        actions={
          <>
            <button type="button" className="btn btn-primary" onClick={() => setAreaModal(true)}>
              <Plus size={15} /> Add Area
            </button>
            <button type="button" className="btn btn-outline" onClick={() => setAcresModal(true)}>
              <Plus size={15} /> Add Acres
            </button>
          </>
        }
      />

      <div className="filter-bar">
        <div className="form-group">
          <label className="form-label">From Date</label>
          <input type="date" className="form-control" value={filters.startDate} onChange={(e) => setFilters((f) => ({ ...f, startDate: e.target.value }))} />
        </div>
        <div className="form-group">
          <label className="form-label">To Date</label>
          <input type="date" className="form-control" value={filters.endDate} onChange={(e) => setFilters((f) => ({ ...f, endDate: e.target.value }))} />
        </div>
        <div className="form-group">
          <label className="form-label">Saltpan</label>
          <select className="form-control" value={filters.saltpanId} onChange={(e) => setFilters((f) => ({ ...f, saltpanId: e.target.value }))}>
            <option value="">All Saltpans</option>
            {masters.saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">Product</label>
          <select className="form-control" value={filters.productId} onChange={(e) => setFilters((f) => ({ ...f, productId: e.target.value }))}>
            <option value="">All Products</option>
            {masters.products.map((p) => <option key={p.ProductId} value={p.ProductId}>{p.ProductName}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">Supervisor</label>
          <select className="form-control" value={filters.supervisorId} onChange={(e) => setFilters((f) => ({ ...f, supervisorId: e.target.value }))}>
            <option value="">All Supervisors</option>
            {masters.supervisors.map((u) => <option key={u.UserId} value={u.UserId}>{u.FullName}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">Report Status</label>
          <select className="form-control" value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}>
            <option value="">All Statuses</option>
            <option value="SUBMITTED">Submitted</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="CORRECTION_REQUESTED">Correction Requested</option>
          </select>
        </div>
      </div>

      {error && <div className="alert-banner danger">{error}</div>}
      {loading && !data ? (
        <div className="state-box">Querying SQL Server 2022 metrics...</div>
      ) : (
        <>
          <div className="kpi-grid">
            <KpiCard label="Total Areas / Total Acres" value={`${k.TotalAreas ?? 0} Areas · ${formatNumber(k.TotalAcres, 2)} Ac`} icon={Layers} variant="navy" />
            <KpiCard label="Patthy (Total / Active / Inactive)" value={`${k.TotalPatthy ?? 0} (${k.ActivePatthy ?? 0} / ${k.InactivePatthy ?? 0})`} icon={Layers} />
            <KpiCard label="Theppam (Total / Active / Inactive)" value={`${k.TotalTheppam ?? 0} (${k.ActiveTheppam ?? 0} / ${k.InactiveTheppam ?? 0})`} icon={Layers} />
            <KpiCard label="Total Salt Production (MT)" value={`${formatNumber(k.TotalSaltProductionMT, 2)} MT`} meta={`Avg ${formatNumber(k.AvgProductionPerAcre, 2)} MT/Acre`} icon={Factory} variant="teal" />
            <KpiCard label="Active vs Inactive Production" value={`${formatNumber(k.ActivePanProductionMT, 2)} / ${formatNumber(k.InactivePanProductionMT, 2)} MT`} icon={Factory} />
            <KpiCard label="Incoming Loads (Load In)" value={`${k.IncomingLoads ?? 0} · ${formatNumber(k.IncomingQtyMT, 2)} MT`} meta={`MD Cost: ${formatCurrency(k.IncomingCost)}`} icon={Activity} />
            <KpiCard label="Outgoing Loads (Load Out)" value={`${k.OutgoingLoads ?? 0} · ${formatNumber(k.OutgoingQtyMT, 2)} MT`} meta={`MD Cost: ${formatCurrency(k.OutgoingCost)}`} icon={Activity} />
            <KpiCard label="Total MD Cost" value={formatCurrency(k.TotalMDCost)} meta="Load In + Load Out MD Cost" icon={IndianRupee} variant="navy" />
            <KpiCard label="Production Value" value={formatCurrency(k.ProductionValue)} meta={`Stock: ${formatNumber(k.TotalSaltStockMT, 2)} MT`} icon={IndianRupee} />
            <KpiCard label="Sales / Overall Revenue" value={formatCurrency(k.OverallRevenue)} meta={`Expenses: ${formatCurrency(k.OperatingExpenses)}`} icon={IndianRupee} />
            <KpiCard label="Net Profit / Loss" value={formatCurrency(k.NetProfitLoss)} variant={(k.NetProfitLoss ?? 0) >= 0 ? 'teal' : 'danger'} icon={IndianRupee} />
            <KpiCard label="Workers Present / Pending Approvals" value={`${k.WorkersPresentToday ?? 0} / ${k.PendingApprovals ?? 0}`} icon={Users} onClick={() => navigate('/reports')} />
          </div>

          {/* MD Cost Configuration (Default ₹10,000 / MT, Separate Load In & Load Out) */}
          <div className="card mb-4" style={{ padding: 16 }}>
            <div className="flex-gap" style={{ justifyContent: 'space-between', flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>MD Cost Configuration (₹ per MT Unit)</div>
                <div className="text-muted" style={{ fontSize: 12 }}>Configure separate Load In and Load Out cost per MT (default ₹10,000/MT). Total MD Cost updates automatically.</div>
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
                      loadDashboard();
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

          {/* Monthly & Yearly Production Analytics */}
          <div className="grid-2 mb-4">
            <div className="card">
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

            <div className="card">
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
              <div className="card-header"><span className="card-title">Area-wise &amp; Acre-wise Salt Production</span></div>
              <DataTable
                keyField="AreaLocation"
                rows={t.areaWiseProduction || []}
                emptyMessage="No area production recorded."
                columns={[
                  { key: 'AreaLocation', label: 'Area' },
                  { key: 'AreaAcres', label: 'Acres', align: 'right', render: (r) => formatNumber(r.AreaAcres, 2) },
                  { key: 'SaltMT', label: 'Salt (MT)', align: 'right', render: (r) => formatNumber(r.SaltMT, 2) },
                  { key: 'ProductionPerAcre', label: 'Avg MT / Acre', align: 'right', render: (r) => formatNumber(r.ProductionPerAcre, 2) },
                ]}
              />
            </div>

            <div className="card">
              <div className="card-header"><span className="card-title">Section-wise (Plot-wise) Production</span></div>
              <DataTable
                keyField="SectionName"
                rows={t.sectionWiseProduction || []}
                emptyMessage="No section production recorded."
                columns={[
                  { key: 'AreaLocation', label: 'Area' },
                  { key: 'SectionName', label: 'Section / Plot' },
                  { key: 'AreaAcres', label: 'Acres', align: 'right', render: (r) => formatNumber(r.AreaAcres, 2) },
                  { key: 'SaltMT', label: 'Salt (MT)', align: 'right', render: (r) => formatNumber(r.SaltMT, 2) },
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
              loadDashboard();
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
              loadDashboard();
            } catch (err) {
              toast.error(getErrorMessage(err));
            }
          }}
        >
          <div className="form-group mb-3">
            <label className="form-label">Select Area / Saltpan *</label>
            <select className="form-control" required value={addAcresForm.saltpanId} onChange={(e) => setAddAcresForm({ ...addAcresForm, saltpanId: e.target.value })}>
              <option value="">Select Area / Pan</option>
              {masters.saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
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
