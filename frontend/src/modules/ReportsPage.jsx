import { useCallback, useEffect, useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import { monthStartIso, todayIso } from '../utils/formatters';
import { formatPanLabel } from '../utils/panDisplay';

const REPORT_TYPES = [
  { id: 'daily-saltpan', label: '1. Daily Saltpan Report', roles: ['SUPERVISOR', 'MANAGER', 'MD'] },
  { id: 'pan-water', label: '2. Pan-wise Water Report', roles: ['SUPERVISOR', 'MANAGER', 'MD'] },
  { id: 'brine-density', label: '3. Brine Density Monitoring Report', roles: ['SUPERVISOR', 'MANAGER', 'MD'] },
  { id: 'gypsum-production', label: '4. Gypsum Production Report', roles: ['SUPERVISOR', 'MANAGER', 'MD'] },
  { id: 'salt-production', label: '5. Salt Production Report', roles: ['SUPERVISOR', 'MANAGER', 'MD'] },
  { id: 'labour-attendance', label: '6. Labour Attendance & Expense Report', roles: ['SUPERVISOR', 'MANAGER', 'MD'] },
  { id: 'machinery-maintenance', label: '7. Machinery Maintenance Report', roles: ['SUPERVISOR', 'MANAGER', 'MD'] },
  { id: 'stock', label: '8. Stock Report', roles: ['MANAGER', 'MD'] },
  { id: 'dispatch', label: '9. Dispatch Report', roles: ['MANAGER', 'MD'] },
  { id: 'sales-invoices', label: '10. Sales Invoices & Receivables Report', roles: ['MANAGER', 'MD'] },
  { id: 'product-weighments', label: '11. Product Weighbridge Report', roles: ['SUPERVISOR', 'MANAGER', 'MD'] },
  { id: 'operating-expense', label: '12. Operating Expense Report', roles: ['MANAGER', 'MD'] },
  { id: 'production-cost', label: '13. Production Cost Report', roles: ['MANAGER', 'MD'] },
  { id: 'monthly-performance', label: '14. Monthly Performance Report', roles: ['MANAGER', 'MD'] },
  { id: 'overall-management', label: '15. Overall Management Report (MD)', roles: ['MD'] },
];

export default function ReportsPage() {
  const { user } = useAuth();
  const { toast } = useToast();

  const availableReports = REPORT_TYPES.filter((r) => r.roles.includes(user?.role));
  const [reportType, setReportType] = useState(availableReports[0]?.id || 'daily-saltpan');
  const [filters, setFilters] = useState({
    startDate: monthStartIso(),
    endDate: todayIso(),
    saltpanId: '',
    productId: '',
    status: '',
  });
  const [saltpans, setSaltpans] = useState([]);
  const [products, setProducts] = useState([]);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    Promise.all([
      axiosClient.get('/saltpans?limit=100'),
      axiosClient.get('/products?limit=50'),
    ]).then(([pRes, prRes]) => {
      setSaltpans(pRes.data.data || []);
      setProducts(prRes.data.data || []);
    }).catch(() => {});
  }, []);

  const buildQueryString = useCallback((format = 'json') => {
    const p = new URLSearchParams({ format });
    Object.entries(filters).forEach(([k, v]) => { if (v) p.set(k, v); });
    return p.toString();
  }, [filters]);

  const loadPreview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axiosClient.get(`/reports/${reportType}?${buildQueryString('json')}`);
      setReport(res.data.data);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [reportType, buildQueryString, toast]);

  useEffect(() => { loadPreview(); }, [loadPreview]);

  const downloadExport = async (format) => {
    try {
      const res = await axiosClient.get(`/reports/${reportType}?${buildQueryString(format)}`, {
        responseType: 'blob',
      });
      const ext = format === 'xlsx' ? 'xlsx' : 'pdf';
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `SBM_${reportType}_${filters.startDate}_to_${filters.endDate}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      toast.success(`Downloaded ${ext.toUpperCase()} report`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <div>
      <PageHeader
        title="Management & Operational Reports"
        subtitle="Filtered Excel (.xlsx) and PDF (.pdf) exports matching exact on-screen records"
        actions={
          <>
            <button type="button" className="btn btn-outline" onClick={() => downloadExport('xlsx')}>
              <FileSpreadsheet size={15} /> Export Excel (.xlsx)
            </button>
            <button type="button" className="btn btn-teal" onClick={() => downloadExport('pdf')}>
              <FileText size={15} /> Export PDF (.pdf)
            </button>
          </>
        }
      />

      <div className="filter-bar">
        <div className="form-group" style={{ minWidth: 250 }}>
          <label className="form-label">Report Type</label>
          <select className="form-control" value={reportType} onChange={(e) => setReportType(e.target.value)}>
            {availableReports.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">From Date</label>
          <input type="date" className="form-control" value={filters.startDate} onChange={(e) => setFilters({ ...filters, startDate: e.target.value })} />
        </div>
        <div className="form-group">
          <label className="form-label">To Date</label>
          <input type="date" className="form-control" value={filters.endDate} onChange={(e) => setFilters({ ...filters, endDate: e.target.value })} />
        </div>
        <div className="form-group">
          <label className="form-label">Saltpan</label>
          <select className="form-control" value={filters.saltpanId} onChange={(e) => setFilters({ ...filters, saltpanId: e.target.value })}>
            <option value="">All Saltpans</option>
            {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">Product</label>
          <select className="form-control" value={filters.productId} onChange={(e) => setFilters({ ...filters, productId: e.target.value })}>
            <option value="">All Products</option>
            {products.map((p) => <option key={p.ProductId} value={p.ProductId}>{p.ProductName}</option>)}
          </select>
        </div>
        <button type="button" className="btn btn-primary" onClick={loadPreview}>
          <Download size={14} /> Refresh
        </button>
      </div>

      {report && (
        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">{report.orgName} — {report.reportTitle}</div>
              <div className="text-muted" style={{ fontSize: 12 }}>
                Period: {report.dateRangeText} | Scope: {report.saltpanScopeText} | Prepared by: {report.preparedBy}
              </div>
            </div>
            <span className="status-badge badge-info">{report.rows.length} rows</span>
          </div>

          <DataTable
            loading={loading}
            columns={report.columns}
            rows={report.rows}
          />

          {Object.keys(report.totals || {}).length > 0 && (
            <div className="card-body" style={{ borderTop: '1px solid var(--color-border)', background: 'var(--color-surface-alt)' }}>
              <strong>Report Totals: </strong>
              {Object.entries(report.totals).map(([k, v]) => (
                <span key={k} style={{ marginRight: 18 }}>
                  <strong>{k}:</strong> {v}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
