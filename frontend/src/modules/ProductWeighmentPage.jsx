import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  CheckCircle2, ClipboardList, Download, Edit3, FileBarChart, IndianRupee, Layers, RefreshCw, Scale, Settings2, Terminal,
} from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import KpiCard from '../components/KpiCard';
import DataTable from '../components/DataTable';
import Modal from '../components/Modal';
import { formatCurrency, formatDate, formatDateTime, formatNumber, monthStartIso, todayIso } from '../utils/formatters';

export default function ProductWeighmentPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const location = useLocation();
  const canEditAudit = ['MANAGER', 'MD', 'ADMIN'].includes(user?.role);

  const segment = location.pathname.split('/')[2] || 'capture';
  const validSegments = ['capture', 'history', 'reports', ...(canEditAudit ? ['pricing'] : [])];
  const tab = validSegments.includes(segment) ? segment : 'capture';
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Live automatic timestamp
  const [nowStr, setNowStr] = useState(() => new Date().toLocaleString('en-IN'));
  useEffect(() => {
    const t = setInterval(() => setNowStr(new Date().toLocaleString('en-IN')), 1000);
    return () => clearInterval(t);
  }, []);

  // Masters
  const [sites, setSites] = useState([]);
  const [plots, setPlots] = useState([]);
  const [saltpans, setSaltpans] = useState([]);
  const [products, setProducts] = useState([]);
  const [harvestPeriods, setHarvestPeriods] = useState({ saltDays: 15, gypsumDays: 30 });

  // Weighment Reports & History
  const [weighmentData, setWeighmentData] = useState({
    entries: [],
    dateWise: [],
    siteWise: [],
    plotWise: [],
    panWise: [],
    summary: { TotalEntries: 0, TotalWeightKg: 0, TotalWeightMT: 0, TotalCost: 0 },
  });
  const [filters, setFilters] = useState({
    startDate: monthStartIso(),
    endDate: todayIso(),
    siteId: '',
    plotId: '',
    productId: '',
  });

  // Serial Weighing Machine State (Physical Web Serial Reading Only — no dummy/manual weights)
  const serialPortRef = useRef(null);
  const readerRef = useRef(null);
  const [portConfig, setPortConfig] = useState({
    comPort: 'COM7',
    baudRate: 9600,
    dataBits: 8,
    parity: 'None',
    stopBits: 1,
    flowControl: 'None',
  });
  const [portConnected, setPortConnected] = useState(false);
  const [capturedKg, setCapturedKg] = useState('');
  const [rawSerialLine, setRawSerialLine] = useState('');
  const [capturedAtIso, setCapturedAtIso] = useState('');
  const [serialLog, setSerialLog] = useState([
    'DIGITAL WEIGHING MACHINE INTERFACE READY.',
    'SELECT SERIAL PORT PARAMETERS AND CLICK [CONNECT & READ SCALE].',
  ]);

  // Selection & Mapping Form
  const [form, setForm] = useState({
    siteId: '',
    siteName: '',
    plotId: '',
    saltpanId: '',
    productId: '',
    ratePerMT: '',
    remarks: '',
  });

  // Authorized Edit Modal (with Audit Trail Reason)
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({
    siteId: '',
    siteName: '',
    plotId: '',
    areaPlotLabel: '',
    saltpanId: '',
    productId: '',
    weightKg: '',
    ratePerMT: '',
    remarks: '',
    editReason: '',
  });

  // Product Rate & GST Config State
  const [pricingRows, setPricingRows] = useState([]);

  const loadMasters = useCallback(async () => {
    try {
      const [sRes, lpRes, spRes, pRes, setRes] = await Promise.all([
        axiosClient.get('/sites'),
        axiosClient.get('/location-plots/pan-data?includePans=1'),
        axiosClient.get('/saltpans?limit=200'),
        axiosClient.get('/products?limit=50'),
        axiosClient.get('/settings').catch(() => ({ data: { data: [] } })),
      ]);
      const stList = Array.isArray(setRes.data?.data) ? setRes.data.data : [];
      const saltD = parseInt(stList.find((x) => x.SettingKey === 'SALT_HARVESTING_PERIOD_DAYS')?.SettingValue || '15', 10);
      const gypD = parseInt(stList.find((x) => x.SettingKey === 'GYPSUM_TAKEN_PERIOD_DAYS')?.SettingValue || '30', 10);
      setHarvestPeriods({
        saltDays: Number.isFinite(saltD) && saltD > 0 ? saltD : 15,
        gypsumDays: Number.isFinite(gypD) && gypD > 0 ? gypD : 30,
      });
      const siteList = Array.isArray(sRes.data?.data) ? sRes.data.data : [];
      const rawPlots = lpRes.data?.data;
      const plotList = Array.isArray(rawPlots) ? rawPlots : (Array.isArray(rawPlots?.plots) ? rawPlots.plots : []);
      const basePanList = Array.isArray(spRes.data?.data) ? spRes.data.data : [];
      const plotNestedPans = plotList.flatMap((pl) => Array.isArray(pl.pans) ? pl.pans : []);
      const seenPanIds = new Set(plotNestedPans.map((p) => Number(p.SaltpanId)));
      const panList = [...plotNestedPans, ...basePanList.filter((p) => !seenPanIds.has(Number(p.SaltpanId)))];
      const rawProds = Array.isArray(pRes.data?.data) ? pRes.data.data : [];
      const prodList = rawProds.filter((p) => ['SALT', 'GYPSUM'].includes(p.Category));

      setSites(siteList);
      setPlots(plotList);
      setSaltpans(panList);
      setProducts(prodList);
      setPricingRows(prodList.map((p) => ({
        ProductId: p.ProductId,
        ProductCode: p.ProductCode,
        ProductName: p.ProductName,
        Unit: p.Unit,
        StandardRatePerMT: String(p.StandardRatePerMT ?? 0),
        GstRatePct: String(p.GstRatePct ?? 0),
      })));

      setForm((prev) => ({
        ...prev,
        siteId: prev.siteId || (siteList[0] ? String(siteList[0].SiteId) : ''),
        siteName: prev.siteName || (siteList[0] ? siteList[0].SiteName : ''),
        plotId: prev.plotId || (plotList[0] ? String(plotList[0].PlotId) : ''),
        productId: prev.productId || (prodList[0] ? String(prodList[0].ProductId) : ''),
        ratePerMT: prev.ratePerMT || (prodList[0]?.StandardRatePerMT ? String(prodList[0].StandardRatePerMT) : ''),
      }));
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  }, [toast]);

  const loadWeighments = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      Object.entries(filters).forEach(([k, v]) => {
        if (v) params.set(k, v);
      });
      const res = await axiosClient.get(`/products/weighments?${params.toString()}`);
      setWeighmentData(res.data?.data || {
        entries: [],
        dateWise: [],
        siteWise: [],
        plotWise: [],
        panWise: [],
        summary: { TotalEntries: 0, TotalWeightKg: 0, TotalWeightMT: 0, TotalCost: 0 },
      });
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [filters, toast]);

  useEffect(() => {
    loadMasters();
  }, [loadMasters]);

  useEffect(() => {
    loadWeighments();
  }, [loadWeighments]);

  const selectedPlotObj = Array.isArray(plots)
    ? plots.find((pl) => String(pl.PlotId) === String(form.plotId))
    : null;

  const filteredSaltpans = useMemo(() => {
    const safePans = Array.isArray(saltpans) ? saltpans : [];
    if (Array.isArray(selectedPlotObj?.pans) && selectedPlotObj.pans.length > 0) {
      return selectedPlotObj.pans;
    }
    if (!form.plotId) return safePans;
    const byPlot = safePans.filter((s) => Number(s.PlotId) === Number(form.plotId));
    if (byPlot.length > 0) return byPlot;
    if (selectedPlotObj?.LocationCode) {
      return safePans.filter((s) => s.Location === selectedPlotObj.LocationCode);
    }
    return safePans;
  }, [saltpans, form.plotId, selectedPlotObj]);

  useEffect(() => {
    if (filteredSaltpans.length > 0 && !filteredSaltpans.some((s) => String(s.SaltpanId) === String(form.saltpanId))) {
      setForm((f) => ({ ...f, saltpanId: String(filteredSaltpans[0].SaltpanId) }));
    }
  }, [filteredSaltpans, form.saltpanId]);

  const handleScalePacket = (line) => {
    const clean = String(line || '').trim();
    if (!clean) return;
    setSerialLog((prev) => [...prev.slice(-80), `[RX] ${clean}`]);
    const match = clean.match(/(\d+(?:\.\d+)?)/);
    if (match) {
      const kgVal = Number(match[1]);
      if (kgVal > 0) {
        setCapturedKg(kgVal.toFixed(3));
        setRawSerialLine(clean);
        setCapturedAtIso(new Date().toISOString());
      }
    }
  };

  const handleConnectSerial = async () => {
    if (!('serial' in navigator)) {
      toast.error('Web Serial API is required for physical weighing scale integration (use Chrome or Edge).');
      return;
    }
    try {
      const port = await navigator.serial.requestPort();
      await port.open({
        baudRate: Number(portConfig.baudRate),
        dataBits: Number(portConfig.dataBits),
        stopBits: Number(portConfig.stopBits),
        parity: portConfig.parity.toLowerCase(),
        flowControl: portConfig.flowControl.toLowerCase() === 'none' ? 'none' : 'hardware',
      });
      serialPortRef.current = port;
      setPortConnected(true);
      setSerialLog((prev) => [
        ...prev,
        `[CONNECTED] ${portConfig.comPort} @ ${portConfig.baudRate} bps (${portConfig.dataBits}-${portConfig.parity[0]}-${portConfig.stopBits})`,
      ]);

      const decoder = new TextDecoderStream();
      port.readable.pipeTo(decoder.writable);
      const reader = decoder.readable.getReader();
      readerRef.current = reader;

      let buffer = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          buffer += value;
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          lines.forEach(handleScalePacket);
          if (!value.includes('\n') && buffer.trim()) {
            handleScalePacket(buffer);
          }
        }
      }
    } catch (err) {
      toast.error(err.message || 'Unable to connect to serial weighing machine');
    }
  };

  const handleCloseSerial = async () => {
    try {
      if (readerRef.current) { await readerRef.current.cancel(); readerRef.current = null; }
      if (serialPortRef.current) { await serialPortRef.current.close(); serialPortRef.current = null; }
    } catch { /* ignore port close race */ }
    setPortConnected(false);
    setSerialLog((prev) => [...prev, `[DISCONNECTED] ${portConfig.comPort}`]);
  };

  useEffect(() => () => {
    handleCloseSerial();
  }, []);

  const weightMT = capturedKg ? Number((Number(capturedKg) / 1000).toFixed(3)) : 0;
  const totalCost = Number((weightMT * Number(form.ratePerMT || 0)).toFixed(2));

  const handleSaveWeighment = async (e) => {
    e.preventDefault();
    if (submitting) return;
    if (!capturedKg || !rawSerialLine || Number(capturedKg) <= 0) {
      toast.error('Please capture a real reading from the connected digital weighing machine first.');
      return;
    }
    if (!form.siteName || !form.saltpanId || !form.productId) {
      toast.error('Please select Site, Area/Plot, Pan Number, and Product.');
      return;
    }

    const areaPlotLabel = selectedPlotObj
      ? `${selectedPlotObj.LocationCode} — ${selectedPlotObj.PlotName}`
      : 'General Plot';

    setSubmitting(true);
    try {
      const res = await axiosClient.post('/products/weighments', {
        entryDate: todayIso(),
        weighedAt: capturedAtIso || new Date().toISOString(),
        siteId: form.siteId ? Number(form.siteId) : null,
        siteName: form.siteName,
        plotId: form.plotId ? Number(form.plotId) : null,
        areaPlotLabel,
        saltpanId: Number(form.saltpanId),
        productId: Number(form.productId),
        comPort: portConfig.comPort,
        baudRate: Number(portConfig.baudRate),
        rawSerialLine,
        weightKg: Number(capturedKg),
        ratePerMT: Number(form.ratePerMT || 0),
        captureSource: 'SERIAL_SCALE',
        remarks: form.remarks.trim() || null,
      });
      const saved = res.data?.data;
      toast.success(`Weighment ${saved?.SlipNumber} saved (${formatNumber(saved?.WeightMT, 3)} MT · ${formatCurrency(saved?.TotalCost)}). Stock updated!`);
      setCapturedKg('');
      setRawSerialLine('');
      setCapturedAtIso('');
      setForm((f) => ({ ...f, remarks: '' }));
      await loadWeighments();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const openEditWeighment = (r) => {
    setEditTarget(r);
    setEditForm({
      siteId: r.SiteId ? String(r.SiteId) : '',
      siteName: r.SiteName || '',
      plotId: r.PlotId ? String(r.PlotId) : '',
      areaPlotLabel: r.AreaPlotLabel || '',
      saltpanId: String(r.SaltpanId),
      productId: String(r.ProductId),
      weightKg: String(r.WeightKg),
      ratePerMT: String(r.RatePerMT),
      remarks: r.Remarks || '',
      editReason: '',
    });
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editTarget) return;
    try {
      await axiosClient.put(`/products/weighments/${editTarget.WeighmentId}`, {
        siteId: editForm.siteId ? Number(editForm.siteId) : null,
        siteName: editForm.siteName,
        plotId: editForm.plotId ? Number(editForm.plotId) : null,
        areaPlotLabel: editForm.areaPlotLabel,
        saltpanId: Number(editForm.saltpanId),
        productId: Number(editForm.productId),
        weightKg: Number(editForm.weightKg),
        ratePerMT: Number(editForm.ratePerMT),
        remarks: editForm.remarks.trim() || null,
        editReason: editForm.editReason.trim(),
      });
      toast.success(`Weighment ${editTarget.SlipNumber} updated with audit log & stock reconciliation.`);
      setEditTarget(null);
      loadWeighments();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleSavePricing = async (row) => {
    try {
      await axiosClient.put(`/products/${row.ProductId}/pricing`, {
        standardRatePerMT: Number(row.StandardRatePerMT || 0),
        gstRatePct: Number(row.GstRatePct || 0),
      });
      toast.success(`Updated rate & GST for ${row.ProductName}`);
      loadMasters();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleDownloadReport = async (fmt) => {
    try {
      const p = new URLSearchParams({ format: fmt });
      if (filters.startDate) p.set('startDate', filters.startDate);
      if (filters.endDate) p.set('endDate', filters.endDate);
      if (filters.productId) p.set('productId', filters.productId);
      const res = await axiosClient.get(`/reports/product-weighments?${p.toString()}`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `SBM_Product_Weighments.${fmt}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <div>
      <PageHeader
        title="Product Weighbridge & Rate Management"
        subtitle="Automatic physical digital weighing machine integration (1 MT = 1,000 KG), site/plot/pan stock mapping, cost calculation & tracking reports"
        actions={
          <div className="flex-gap">
            <button type="button" className="btn btn-outline btn-sm" onClick={() => handleDownloadReport('xlsx')}>
              <Download size={14} /> Excel
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => handleDownloadReport('pdf')}>
              <Download size={14} /> PDF
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => { loadMasters(); loadWeighments(); }}>
              <RefreshCw size={14} /> Refresh
            </button>
          </div>
        }
      />

      <div className="kpi-grid mb-4">
        <KpiCard label="Weighment Entries" value={weighmentData.summary?.TotalEntries ?? 0} icon={Scale} variant="navy" />
        <KpiCard label="Total Weight (KG)" value={`${formatNumber(weighmentData.summary?.TotalWeightKg, 3)} KG`} icon={Scale} />
        <KpiCard label="Total Production Weight (MT)" value={`${formatNumber(weighmentData.summary?.TotalWeightMT, 3)} MT`} icon={Layers} variant="teal" />
        <KpiCard label="Overall Cost Summary" value={formatCurrency(weighmentData.summary?.TotalCost)} icon={IndianRupee} variant="navy" />
      </div>

      <div className="tab-bar mb-4">
        <NavLink
          to="/product-weighing/capture"
          className={() => `tab-btn ${tab === 'capture' ? 'active' : ''}`}
          style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <Terminal size={14} />
          Weighing Capture
        </NavLink>
        <NavLink
          to="/product-weighing/history"
          className={() => `tab-btn ${tab === 'history' ? 'active' : ''}`}
          style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <ClipboardList size={14} />
          Weighment History ({weighmentData.entries?.length || 0})
        </NavLink>
        <NavLink
          to="/product-weighing/reports"
          className={() => `tab-btn ${tab === 'reports' ? 'active' : ''}`}
          style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <FileBarChart size={14} />
          Weight &amp; Cost Reports
        </NavLink>
        {canEditAudit && (
          <NavLink
            to="/product-weighing/pricing"
            className={() => `tab-btn ${tab === 'pricing' ? 'active' : ''}`}
            style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Settings2 size={14} />
            Product Rates &amp; GST
          </NavLink>
        )}
      </div>

      {tab === 'capture' && (
        <div className="grid-2" style={{ alignItems: 'start' }}>
          {/* Left: Physical Serial Scale Connection */}
          <div className="card">
            <div className="card-header">
              <span className="card-title"><Terminal size={15} /> Physical Digital Weighing Scale</span>
              <span className={`badge ${portConnected ? 'badge-approved' : 'badge-pending'}`}>
                {portConnected ? 'SCALE CONNECTED' : 'SCALE DISCONNECTED'}
              </span>
            </div>
            <div className="card-body space-y-3">
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">Serial Port</label>
                  <select className="form-control" value={portConfig.comPort} onChange={(e) => setPortConfig({ ...portConfig, comPort: e.target.value })}>
                    {['COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8'].map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Baud Rate</label>
                  <select className="form-control" value={portConfig.baudRate} onChange={(e) => setPortConfig({ ...portConfig, baudRate: Number(e.target.value) })}>
                    {[2400, 4800, 9600, 19200, 38400, 115200].map((b) => <option key={b} value={b}>{b}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Data Bits</label>
                  <select className="form-control" value={portConfig.dataBits} onChange={(e) => setPortConfig({ ...portConfig, dataBits: Number(e.target.value) })}>
                    <option value={8}>8</option>
                    <option value={7}>7</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Parity</label>
                  <select className="form-control" value={portConfig.parity} onChange={(e) => setPortConfig({ ...portConfig, parity: e.target.value })}>
                    <option value="None">None</option>
                    <option value="Even">Even</option>
                    <option value="Odd">Odd</option>
                  </select>
                </div>
              </div>

              <div className="flex-gap">
                <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={handleConnectSerial}>
                  Connect &amp; Read Scale
                </button>
                <button type="button" className="btn btn-outline" style={{ flex: 1 }} onClick={handleCloseSerial} disabled={!portConnected}>
                  Close Port
                </button>
              </div>

              <div style={{ background: '#f0f9ff', border: '1.5px solid #7dd3fc', borderRadius: 10, padding: 14, textAlign: 'center' }}>
                <div style={{ fontSize: 28, fontWeight: 800, color: '#0c4a6e', fontFamily: 'monospace' }}>
                  {capturedKg ? `${capturedKg} KG` : '---.--- KG'}
                </div>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#0369a1', marginTop: 4 }}>
                  Converted Weight: {formatNumber(weightMT, 3)} MT (1 MT = 1,000 KG)
                </div>
                {rawSerialLine && (
                  <div style={{ fontSize: 11, color: '#475569', marginTop: 4 }}>
                    Raw Packet: <code>{rawSerialLine}</code>
                  </div>
                )}
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 700 }}>Live Scale Stream ({portConfig.comPort})</span>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setSerialLog([])}>Clear Log</button>
                </div>
                <pre style={{ height: 150, overflowY: 'auto', background: '#0f172a', color: '#e2e8f0', borderRadius: 8, padding: 10, fontSize: 11.5, margin: 0 }}>
                  {serialLog.join('\n') || 'Waiting for hardware scale packet...'}
                </pre>
              </div>
            </div>
          </div>

          {/* Right: Site, Area/Plot, Pan, Product & Cost Recording */}
          <div className="card">
            <div className="card-header">
              <span className="card-title"><Scale size={15} /> Weighment Entry &amp; Stock Mapping</span>
              <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Auto Stock Sync</span>
            </div>
            <form onSubmit={handleSaveWeighment} className="card-body">
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">Date &amp; Time (Automatic)</label>
                  <input className="form-control" readOnly value={nowStr} />
                </div>

                <div className="form-group">
                  <label className="form-label">Site Name *</label>
                  <select
                    required
                    className="form-control"
                    value={form.siteId}
                    onChange={(e) => {
                      const s = sites.find((x) => String(x.SiteId) === e.target.value);
                      setForm({ ...form, siteId: e.target.value, siteName: s ? s.SiteName : '' });
                    }}
                  >
                    {sites.map((s) => <option key={s.SiteId} value={s.SiteId}>{s.SiteName}</option>)}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Area / Plot Number *</label>
                  <select
                    required
                    className="form-control"
                    value={form.plotId}
                    onChange={(e) => setForm({ ...form, plotId: e.target.value })}
                  >
                    {plots.map((pl) => (
                      <option key={pl.PlotId} value={pl.PlotId}>{pl.LocationCode} — {pl.PlotName}</option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Pan Number *</label>
                  <select
                    required
                    className="form-control"
                    value={form.saltpanId}
                    onChange={(e) => setForm({ ...form, saltpanId: e.target.value })}
                  >
                    {filteredSaltpans.map((p) => (
                      <option key={p.SaltpanId} value={p.SaltpanId}>{p.PanNumber} — {p.PanName}</option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Product Name *</label>
                  <select
                    required
                    className="form-control"
                    value={form.productId}
                    onChange={(e) => {
                      const p = products.find((x) => String(x.ProductId) === e.target.value);
                      setForm({
                        ...form,
                        productId: e.target.value,
                        ratePerMT: p?.StandardRatePerMT ? String(p.StandardRatePerMT) : form.ratePerMT,
                      });
                    }}
                  >
                    {products.map((p) => <option key={p.ProductId} value={p.ProductId}>{p.ProductName} ({p.ProductCode})</option>)}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Rate per MT (₹) *</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    className="form-control"
                    value={form.ratePerMT}
                    onChange={(e) => setForm({ ...form, ratePerMT: e.target.value })}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Captured Weight (KG)</label>
                  <input className="form-control" readOnly value={capturedKg || 'Waiting for scale reading...'} />
                </div>

                <div className="form-group">
                  <label className="form-label">Converted Weight (MT)</label>
                  <input className="form-control" readOnly value={formatNumber(weightMT, 3)} />
                </div>

                <div className="form-group">
                  <label className="form-label">Total Cost (Weight MT × Rate)</label>
                  <input className="form-control" readOnly value={formatCurrency(totalCost)} />
                </div>

                <div className="form-group">
                  <label className="form-label">Remarks</label>
                  <input
                    className="form-control"
                    placeholder="Optional weighment note"
                    value={form.remarks}
                    onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                  />
                </div>
              </div>

              <div className="mt-4" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="submit"
                  className="btn btn-teal"
                  disabled={submitting || !capturedKg || Number(capturedKg) <= 0}
                >
                  <CheckCircle2 size={14} /> {submitting ? 'Recording...' : 'Record Weighment & Update Stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className="space-y-4">
          <div className="card">
            <div className="card-body">
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">Start Date</label>
                  <input type="date" className="form-control" value={filters.startDate} onChange={(e) => setFilters({ ...filters, startDate: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">End Date</label>
                  <input type="date" className="form-control" value={filters.endDate} onChange={(e) => setFilters({ ...filters, endDate: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Site</label>
                  <select className="form-control" value={filters.siteId} onChange={(e) => setFilters({ ...filters, siteId: e.target.value })}>
                    <option value="">All Sites</option>
                    {sites.map((s) => <option key={s.SiteId} value={s.SiteId}>{s.SiteName}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Product</label>
                  <select className="form-control" value={filters.productId} onChange={(e) => setFilters({ ...filters, productId: e.target.value })}>
                    <option value="">All Products</option>
                    {products.map((p) => <option key={p.ProductId} value={p.ProductId}>{p.ProductName}</option>)}
                  </select>
                </div>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <span className="card-title">Complete Weighment Transaction History</span>
              {(weighmentData.entries || []).length === 0 && (
                <span style={{ fontSize: 11, color: '#92400e', background: '#fef3c7', padding: '2px 8px', borderRadius: 999, fontWeight: 700 }}>
                  Virtual Preview Data
                </span>
              )}
            </div>
            <DataTable
              keyField="WeighmentId"
              loading={loading}
              rows={(weighmentData.entries || []).length > 0 ? weighmentData.entries : (() => {
                const todayStr = todayIso();
                const addDays = (dStr, days) => {
                  const d = new Date(`${dStr}T00:00:00Z`);
                  d.setUTCDate(d.getUTCDate() + days);
                  return d.toISOString().slice(0, 10);
                };
                return [
                  {
                    WeighmentId: 'preview-1',
                    SlipNumber: 'WM-2026-0001',
                    WeighedAt: `${todayStr}T09:30:00`,
                    SiteName: 'SBM Saltpan Site',
                    AreaPlotLabel: 'KKS / Plot 1',
                    PanNumber: 'KKS-1-P01',
                    ProductName: 'Crystal Salt',
                    WeightKg: 12500,
                    WeightMT: 12.5,
                    RatePerMT: 2500,
                    TotalCost: 31250,
                    NextHarvestDate: addDays(todayStr, harvestPeriods.saltDays),
                    isVirtualPreview: true,
                  },
                  {
                    WeighmentId: 'preview-2',
                    SlipNumber: 'WM-2026-0002',
                    WeighedAt: `${todayStr}T11:15:00`,
                    SiteName: 'SBM Saltpan Site',
                    AreaPlotLabel: 'TSM-1 / North Plot',
                    PanNumber: 'TSM1-N-T02',
                    ProductName: 'Gypsum',
                    WeightKg: 8400,
                    WeightMT: 8.4,
                    RatePerMT: 1800,
                    TotalCost: 15120,
                    NextHarvestDate: addDays(todayStr, harvestPeriods.gypsumDays),
                    isVirtualPreview: true,
                  },
                ];
              })()}
              emptyMessage="No weighing machine entries recorded yet."
              columns={[
                { key: 'SlipNumber', label: 'Slip #', render: (r) => <strong>{r.SlipNumber}</strong> },
                { key: 'WeighedAt', label: 'Date & Time', render: (r) => formatDateTime(r.WeighedAt) },
                { key: 'SiteName', label: 'Site Name' },
                { key: 'AreaPlotLabel', label: 'Area / Plot' },
                { key: 'PanNumber', label: 'Pan Number' },
                { key: 'ProductName', label: 'Product' },
                { key: 'WeightKg', label: 'Weight (KG)', align: 'right', render: (r) => formatNumber(r.WeightKg, 3) },
                { key: 'WeightMT', label: 'Weight (MT)', align: 'right', render: (r) => <strong>{formatNumber(r.WeightMT, 3)}</strong> },
                { key: 'RatePerMT', label: 'Rate/MT', align: 'right', render: (r) => formatCurrency(r.RatePerMT) },
                { key: 'TotalCost', label: 'Total Cost', align: 'right', render: (r) => <strong>{formatCurrency(r.TotalCost)}</strong> },
                { key: 'NextHarvestDate', label: 'Next Harvesting Date', render: (r) => (r.NextHarvestDate ? <strong>{formatDate(r.NextHarvestDate)}</strong> : '—') },
                {
                  key: 'actions',
                  label: 'Action',
                  render: (r) => canEditAudit && !r.isVirtualPreview && (
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => openEditWeighment(r)}>
                      <Edit3 size={13} /> Edit
                    </button>
                  ),
                },
              ]}
            />
          </div>
        </div>
      )}

      {tab === 'reports' && (
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <div className="card">
            <div className="card-header"><span className="card-title">Date-wise Weight &amp; Cost</span></div>
            <DataTable
              rows={weighmentData.dateWise || []}
              emptyMessage="No date-wise weighments found."
              columns={[
                { key: 'EntryDate', label: 'Date', render: (r) => formatDate(r.EntryDate) },
                { key: 'EntryCount', label: 'Entries', align: 'right' },
                { key: 'TotalWeightKg', label: 'KG', align: 'right', render: (r) => formatNumber(r.TotalWeightKg, 3) },
                { key: 'TotalWeightMT', label: 'MT', align: 'right', render: (r) => <strong>{formatNumber(r.TotalWeightMT, 3)}</strong> },
                { key: 'TotalCost', label: 'Total Cost', align: 'right', render: (r) => formatCurrency(r.TotalCost) },
              ]}
            />
          </div>

          <div className="card">
            <div className="card-header"><span className="card-title">Site-wise Weight &amp; Cost</span></div>
            <DataTable
              rows={weighmentData.siteWise || []}
              emptyMessage="No site-wise weighments found."
              columns={[
                { key: 'SiteName', label: 'Site Name' },
                { key: 'EntryCount', label: 'Entries', align: 'right' },
                { key: 'TotalWeightKg', label: 'KG', align: 'right', render: (r) => formatNumber(r.TotalWeightKg, 3) },
                { key: 'TotalWeightMT', label: 'MT', align: 'right', render: (r) => <strong>{formatNumber(r.TotalWeightMT, 3)}</strong> },
                { key: 'TotalCost', label: 'Total Cost', align: 'right', render: (r) => formatCurrency(r.TotalCost) },
              ]}
            />
          </div>

          <div className="card">
            <div className="card-header"><span className="card-title">Plot-wise Weight &amp; Cost</span></div>
            <DataTable
              rows={weighmentData.plotWise || []}
              emptyMessage="No plot-wise weighments found."
              columns={[
                { key: 'AreaPlotLabel', label: 'Area / Plot' },
                { key: 'EntryCount', label: 'Entries', align: 'right' },
                { key: 'TotalWeightKg', label: 'KG', align: 'right', render: (r) => formatNumber(r.TotalWeightKg, 3) },
                { key: 'TotalWeightMT', label: 'MT', align: 'right', render: (r) => <strong>{formatNumber(r.TotalWeightMT, 3)}</strong> },
                { key: 'TotalCost', label: 'Total Cost', align: 'right', render: (r) => formatCurrency(r.TotalCost) },
              ]}
            />
          </div>

          <div className="card">
            <div className="card-header"><span className="card-title">Pan Number-wise Weight &amp; Cost</span></div>
            <DataTable
              rows={weighmentData.panWise || []}
              emptyMessage="No pan-wise weighments found."
              columns={[
                { key: 'PanNumber', label: 'Pan Number' },
                { key: 'ProductName', label: 'Product' },
                { key: 'TotalWeightKg', label: 'KG', align: 'right', render: (r) => formatNumber(r.TotalWeightKg, 3) },
                { key: 'TotalWeightMT', label: 'MT', align: 'right', render: (r) => <strong>{formatNumber(r.TotalWeightMT, 3)}</strong> },
                { key: 'TotalCost', label: 'Total Cost', align: 'right', render: (r) => formatCurrency(r.TotalCost) },
              ]}
            />
          </div>
        </div>
      )}

      {tab === 'pricing' && canEditAudit && (
        <div className="card">
          <div className="card-header">
            <span className="card-title">Product Master Selling Rates &amp; GST Configuration</span>
            <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Applies automatically in Sales Billing &amp; Weighment</span>
          </div>
          <DataTable
            keyField="ProductId"
            rows={pricingRows}
            columns={[
              { key: 'ProductCode', label: 'Code' },
              { key: 'ProductName', label: 'Product Name', render: (r) => <strong>{r.ProductName}</strong> },
              { key: 'Unit', label: 'Unit' },
              {
                key: 'StandardRatePerMT',
                label: 'Standard Rate / MT (₹)',
                render: (r) => (
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="form-control"
                    style={{ width: 140 }}
                    value={r.StandardRatePerMT}
                    onChange={(e) => setPricingRows((rows) => rows.map((x) => (x.ProductId === r.ProductId ? { ...x, StandardRatePerMT: e.target.value } : x)))}
                  />
                ),
              },
              {
                key: 'GstRatePct',
                label: 'GST Rate (%)',
                render: (r) => (
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    className="form-control"
                    style={{ width: 110 }}
                    value={r.GstRatePct}
                    onChange={(e) => setPricingRows((rows) => rows.map((x) => (x.ProductId === r.ProductId ? { ...x, GstRatePct: e.target.value } : x)))}
                  />
                ),
              },
              {
                key: 'save',
                label: 'Action',
                render: (r) => (
                  <button type="button" className="btn btn-teal btn-sm" onClick={() => handleSavePricing(r)}>
                    Save Rate &amp; GST
                  </button>
                ),
              },
            ]}
          />
        </div>
      )}

      {/* Authorized Edit Weighment Modal with Mandatory Audit Trail */}
      <Modal
        isOpen={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title={`Edit Weighment — ${editTarget?.SlipNumber || ''} (Audit Logged)`}
      >
        <form onSubmit={handleSaveEdit} className="space-y-3">
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Site Name *</label>
              <select
                required
                className="form-control"
                value={editForm.siteId}
                onChange={(e) => {
                  const s = sites.find((x) => String(x.SiteId) === e.target.value);
                  setEditForm({ ...editForm, siteId: e.target.value, siteName: s ? s.SiteName : editForm.siteName });
                }}
              >
                {sites.map((s) => <option key={s.SiteId} value={s.SiteId}>{s.SiteName}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Pan Number *</label>
              <select
                required
                className="form-control"
                value={editForm.saltpanId}
                onChange={(e) => setEditForm({ ...editForm, saltpanId: e.target.value })}
              >
                {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{p.PanNumber}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Weight (KG) *</label>
              <input
                type="number"
                step="0.001"
                min="0.001"
                required
                className="form-control"
                value={editForm.weightKg}
                onChange={(e) => setEditForm({ ...editForm, weightKg: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label className="form-label">Rate per MT (₹) *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                className="form-control"
                value={editForm.ratePerMT}
                onChange={(e) => setEditForm({ ...editForm, ratePerMT: e.target.value })}
              />
            </div>
            <div className="form-group full">
              <label className="form-label">Audit Trail Reason (Required) *</label>
              <input
                required
                minLength={3}
                className="form-control"
                placeholder="Reason for correction..."
                value={editForm.editReason}
                onChange={(e) => setEditForm({ ...editForm, editReason: e.target.value })}
              />
            </div>
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setEditTarget(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Correction</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
