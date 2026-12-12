import { useCallback, useEffect, useRef, useState } from 'react';
import { Scale, Sliders, Terminal } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatDateTime, formatNumber } from '../utils/formatters';

export default function InventoryPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const canAdjustStock = user?.role === 'MANAGER';
  const [tab, setTab] = useState('central');
  const [centralStock, setCentralStock] = useState([]);
  const [panStock, setPanStock] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [products, setProducts] = useState([]);
  const [verifications, setVerifications] = useState([]);
  const [loading, setLoading] = useState(true);

  // Weighbridge Hyper Terminal & Stock Verification State
  const serialPortRef = useRef(null);
  const readerRef = useRef(null);
  const [portConfig, setPortConfig] = useState({
    comPort: 'COM7',
    baudRate: 9600,
    dataBits: 8,
    parity: 'None',
    stopBits: 1,
    flowControl: 'None',
    description: 'Weighbridge Terminal',
  });
  const [portConnected, setPortConnected] = useState(false);
  const [scaleKg, setScaleKg] = useState('0.000');
  const [serialLog, setSerialLog] = useState([
    'INITIALIZING SERIAL DIAGNOSTIC SYSTEM...',
    'TARGET HARDWARE: COM7 @ 9600 bps (8-N-1)',
    'READY. CLICK [READ DATA] TO CAPTURE REAL-TIME PACKETS.',
  ]);
  const [verifyProductId, setVerifyProductId] = useState('');
  const [verifyRemarks, setVerifyRemarks] = useState('');

  const [adjModal, setAdjModal] = useState(false);
  const [adjForm, setAdjForm] = useState({
    productId: '',
    adjustmentType: 'PURCHASE_RECEIPT',
    quantityMT: '',
    reason: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, pRes, tRes, prRes, vRes] = await Promise.all([
        axiosClient.get('/stock?scope=central'),
        axiosClient.get('/stock?scope=pan'),
        axiosClient.get('/stock-transactions?limit=50'),
        axiosClient.get('/products?limit=50'),
        axiosClient.get('/stock/verifications'),
      ]);
      setCentralStock(cRes.data.data || []);
      setPanStock(pRes.data.data || []);
      setTransactions(tRes.data.data || []);
      setVerifications(vRes.data.data || []);
      const prods = prRes.data.data || [];
      setProducts(prods);
      if (prods[0]) {
        setAdjForm((f) => ({ ...f, productId: f.productId || prods[0].ProductId }));
        setVerifyProductId((id) => id || String(prods[0].ProductId));
      }
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const handleAdjust = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post('/stock/adjust', {
        productId: Number(adjForm.productId),
        adjustmentType: adjForm.adjustmentType,
        quantityMT: Number(adjForm.quantityMT),
        reason: adjForm.reason,
      });
      toast.success('Stock balance adjusted & transaction logged');
      setAdjModal(false);
      setAdjForm({ ...adjForm, quantityMT: '', reason: '' });
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const appendLog = (line) => {
    setSerialLog((prev) => [...prev.slice(-80), line]);
    const match = String(line).match(/(\d+(?:\.\d+)?)/);
    if (match) setScaleKg(Number(match[1]).toFixed(3));
  };

  const handleReadSerial = async () => {
    if (!('serial' in navigator)) {
      toast.error('Web Serial API not supported in this browser. Use Chrome/Edge or Send Test Packet.');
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
      appendLog(`[CONNECTED] ${portConfig.comPort} @ ${portConfig.baudRate} bps (${portConfig.dataBits}-${portConfig.parity[0]}-${portConfig.stopBits})`);

      const decoder = new TextDecoderStream();
      port.readable.pipeTo(decoder.writable);
      const reader = decoder.readable.getReader();
      readerRef.current = reader;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value && value.trim()) appendLog(`[RX] ${value.trim()}`);
      }
    } catch (err) {
      toast.error(err.message || 'Could not open serial port');
    }
  };

  const handleCloseSerial = async () => {
    try {
      if (readerRef.current) { await readerRef.current.cancel(); readerRef.current = null; }
      if (serialPortRef.current) { await serialPortRef.current.close(); serialPortRef.current = null; }
    } catch (_) {}
    setPortConnected(false);
    appendLog(`[CLOSED] ${portConfig.comPort}`);
  };

  const handleSendTestPacket = () => {
    const sampleKg = (Math.random() * 15000 + 5000).toFixed(3);
    appendLog(`[TEST RX] ST,GS,+${sampleKg} kg`);
  };

  const handleVerifyStock = async (e) => {
    e.preventDefault();
    try {
      const res = await axiosClient.post('/stock/verify', {
        productId: Number(verifyProductId),
        ...portConfig,
        scaleWeightKg: Number(scaleKg || 0),
        remarks: verifyRemarks || null,
      });
      const v = res.data.data;
      if (v.VerificationStatus === 'VARIANCE_DETECTED') {
        toast.error(`Variance Detected! Scale: ${v.VerifiedQuantityMT} MT vs ERP: ${v.ErpClosingStockMT} MT`);
      } else {
        toast.success(`Stock Verified & Matched (${v.VerifiedQuantityMT} MT)`);
      }
      setVerifyRemarks('');
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <div>
      <PageHeader
        title={canAdjustStock ? 'Inventory & Stock Management' : 'Stock Performance — Read Only'}
        subtitle={canAdjustStock
          ? 'Review salt, gypsum, and bittern stock and record authorized adjustments.'
          : 'View salt, gypsum, and bittern stock balances and movement history.'}
        actions={canAdjustStock && (
          <button type="button" className="btn btn-teal" onClick={() => setAdjModal(true)}>
            <Sliders size={15} /> Receipt / Stock Adjustment
          </button>
        )}
      />

      <div className="tab-bar">
        <button type="button" className={`tab-btn ${tab === 'central' ? 'active' : ''}`} onClick={() => setTab('central')}>Central Product Stock</button>
        <button type="button" className={`tab-btn ${tab === 'pan' ? 'active' : ''}`} onClick={() => setTab('pan')}>Pan-wise Stock</button>
        <button type="button" className={`tab-btn ${tab === 'ledger' ? 'active' : ''}`} onClick={() => setTab('ledger')}>Movement Ledger</button>
        <button type="button" className={`tab-btn ${tab === 'verify' ? 'active' : ''}`} onClick={() => setTab('verify')}>Weighbridge Stock Verification</button>
      </div>

      {tab === 'central' && (
        <div className="card">
          <DataTable
            keyField="StockId"
            loading={loading}
            rows={centralStock}
            columns={[
              { key: 'ProductCode', label: 'Code' },
              { key: 'ProductName', label: 'Product' },
              { key: 'Unit', label: 'Unit' },
              { key: 'OpeningStockMT', label: 'Opening', align: 'right', render: (r) => formatNumber(r.OpeningStockMT, 3) },
              { key: 'ProductionReceiptsMT', label: 'Production', align: 'right', render: (r) => formatNumber(r.ProductionReceiptsMT, 3) },
              { key: 'PurchaseReceiptsMT', label: 'Receipts', align: 'right', render: (r) => formatNumber(r.PurchaseReceiptsMT, 3) },
              { key: 'DispatchOutMT', label: 'Dispatched', align: 'right', render: (r) => formatNumber(r.DispatchOutMT, 3) },
              { key: 'ApprovedAdjustmentsMT', label: 'Adjustments', align: 'right', render: (r) => formatNumber(r.ApprovedAdjustmentsMT, 3) },
              { key: 'ClosingStockMT', label: 'Closing Stock', align: 'right', render: (r) => <strong>{formatNumber(r.ClosingStockMT, 3)} {r.Unit}</strong> },
              { key: 'IsLowStock', label: 'Status', render: (r) => r.IsLowStock ? <StatusBadge status="BREAKDOWN" /> : <StatusBadge status="ACTIVE" /> },
            ]}
          />
        </div>
      )}

      {tab === 'pan' && (
        <div className="card">
          <DataTable
            keyField="StockId"
            loading={loading}
            rows={panStock}
            emptyMessage="No pan-wise stock movements recorded yet."
            columns={[
              { key: 'PanNumber', label: 'Saltpan', render: (r) => `${r.PanNumber} — ${r.PanName}` },
              { key: 'ProductName', label: 'Product' },
              { key: 'ProductionReceiptsMT', label: 'Production Credited', align: 'right', render: (r) => formatNumber(r.ProductionReceiptsMT, 3) },
              { key: 'ClosingStockMT', label: 'Pan Balance', align: 'right', render: (r) => <strong>{formatNumber(r.ClosingStockMT, 3)} {r.Unit}</strong> },
            ]}
          />
        </div>
      )}

      {tab === 'ledger' && (
        <div className="card">
          <DataTable
            keyField="TransactionId"
            loading={loading}
            rows={transactions}
            columns={[
              { key: 'TransactionDate', label: 'Timestamp', render: (r) => formatDateTime(r.TransactionDate) },
              { key: 'ProductName', label: 'Product' },
              { key: 'TransactionType', label: 'Type' },
              { key: 'QuantityMT', label: 'Qty', align: 'right', render: (r) => formatNumber(r.QuantityMT, 3) },
              { key: 'BalanceBeforeMT', label: 'Before', align: 'right', render: (r) => formatNumber(r.BalanceBeforeMT, 3) },
              { key: 'BalanceAfterMT', label: 'After', align: 'right', render: (r) => <strong>{formatNumber(r.BalanceAfterMT, 3)}</strong> },
              { key: 'Reason', label: 'Reference / Reason' },
              { key: 'CreatedByName', label: 'By' },
            ]}
          />
        </div>
      )}

      {tab === 'verify' && (
        <div className="space-y-4">
          <div className="grid-2">
            {/* Left: RS-232 COM Port Configuration & Scale Weight Indicator */}
            <div className="card" style={{ padding: 18 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <span className="card-title"><Terminal size={15} style={{ display: 'inline', marginRight: 6 }} /> Hyper Terminal — Weighbridge Port</span>
                <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: portConnected ? '#dcfce7' : '#f1f5f9', color: portConnected ? '#166534' : '#475569' }}>
                  {portConnected ? 'PORT CONNECTED' : 'PORT IDLE'}
                </span>
              </div>
              <div className="form-grid mb-3">
                <div className="form-group">
                  <label className="form-label">Port</label>
                  <select className="form-control" value={portConfig.comPort} onChange={(e) => setPortConfig({ ...portConfig, comPort: e.target.value })}>
                    {['COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8'].map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Bits Per Sec</label>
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
                <div className="form-group">
                  <label className="form-label">Stop Bits</label>
                  <select className="form-control" value={portConfig.stopBits} onChange={(e) => setPortConfig({ ...portConfig, stopBits: Number(e.target.value) })}>
                    <option value={1}>1</option>
                    <option value={2}>2</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Flow Control</label>
                  <select className="form-control" value={portConfig.flowControl} onChange={(e) => setPortConfig({ ...portConfig, flowControl: e.target.value })}>
                    <option value="None">None</option>
                    <option value="Hardware">Hardware</option>
                  </select>
                </div>
              </div>

              <div style={{ background: '#f5f3ff', border: '1.5px solid #c4b5fd', borderRadius: 10, padding: 14, textAlign: 'center', marginBottom: 12 }}>
                <div style={{ fontSize: 30, fontWeight: 800, color: '#4c1d95', fontFamily: 'monospace' }}>{scaleKg}</div>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#6d28d9' }}>
                  SCALE WEIGHT INDICATOR (KG) · {(Number(scaleKg || 0) / 1000).toFixed(3)} MT
                </div>
              </div>

              <div className="flex-gap" style={{ marginBottom: 12 }}>
                <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={handleReadSerial}>Read Data</button>
                <button type="button" className="btn btn-outline" style={{ flex: 1 }} onClick={handleCloseSerial}>Close Port</button>
              </div>

              {/* Verify Against ERP Stock Form */}
              <form onSubmit={handleVerifyStock} style={{ borderTop: '1px solid #e2e8f0', paddingTop: 12 }}>
                <div className="form-grid mb-3">
                  <div className="form-group">
                    <label className="form-label">Product to Verify *</label>
                    <select className="form-control" required value={verifyProductId} onChange={(e) => setVerifyProductId(e.target.value)}>
                      {products.map((p) => <option key={p.ProductId} value={p.ProductId}>{p.ProductName}</option>)}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Manual / Scale Weight (KG)</label>
                    <input type="number" step="0.001" min="0" className="form-control" value={scaleKg} onChange={(e) => setScaleKg(e.target.value)} />
                  </div>
                  <div className="form-group full">
                    <label className="form-label">Verification Remarks</label>
                    <input className="form-control" placeholder="Slip / weighbridge verification note..." value={verifyRemarks} onChange={(e) => setVerifyRemarks(e.target.value)} />
                  </div>
                </div>
                <button type="submit" className="btn btn-teal" style={{ width: '100%' }}>
                  <Scale size={15} /> Verify Stock Against ERP
                </button>
              </form>
            </div>

            {/* Right: Serial Stream Log */}
            <div className="card" style={{ padding: 18, display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span className="card-title">Serial Stream Log ({portConfig.comPort})</span>
                <div className="flex-gap">
                  <button type="button" className="btn btn-outline btn-sm" onClick={handleSendTestPacket}>Send Test Packet</button>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setSerialLog([])}>Clear Screen</button>
                </div>
              </div>
              <pre style={{ flex: 1, minHeight: 320, maxHeight: 420, overflowY: 'auto', background: '#faf5ff', border: '1px solid #e9d5ff', borderRadius: 8, padding: 12, fontSize: 12, color: '#3b0764', margin: 0 }}>
                {serialLog.join('\n') || 'Log cleared.'}
              </pre>
            </div>
          </div>

          <div className="card">
            <div className="card-header"><span className="card-title">Stock Verification History</span></div>
            <DataTable
              keyField="VerificationId"
              loading={loading}
              rows={verifications}
              emptyMessage="No weighbridge stock verifications recorded yet."
              columns={[
                { key: 'VerifiedAt', label: 'Date & Time', render: (r) => formatDateTime(r.VerifiedAt) },
                { key: 'ProductName', label: 'Product' },
                { key: 'ComPort', label: 'Port', render: (r) => `${r.ComPort} @ ${r.BaudRate}` },
                { key: 'ScaleWeightKg', label: 'Scale (KG)', align: 'right', render: (r) => formatNumber(r.ScaleWeightKg, 3) },
                { key: 'VerifiedQuantityMT', label: 'Verified (MT)', align: 'right', render: (r) => formatNumber(r.VerifiedQuantityMT, 3) },
                { key: 'ErpClosingStockMT', label: 'ERP Stock (MT)', align: 'right', render: (r) => formatNumber(r.ErpClosingStockMT, 3) },
                { key: 'VarianceMT', label: 'Variance (MT)', align: 'right', render: (r) => <strong>{formatNumber(r.VarianceMT, 3)}</strong> },
                { key: 'VerificationStatus', label: 'Status', render: (r) => <StatusBadge status={r.VerificationStatus === 'MATCHED' ? 'ACTIVE' : 'HIGH'} /> },
                { key: 'VerifiedByName', label: 'Verified By' },
              ]}
            />
          </div>
        </div>
      )}

      {canAdjustStock && <Modal isOpen={adjModal} onClose={() => setAdjModal(false)} title="Record Receipt / Authorized Stock Adjustment" narrow>
        <form onSubmit={handleAdjust}>
          <div className="form-group mb-3">
            <label className="form-label">Product *</label>
            <select className="form-control" required value={adjForm.productId} onChange={(e) => setAdjForm({ ...adjForm, productId: e.target.value })}>
              {products.map((p) => <option key={p.ProductId} value={p.ProductId}>{p.ProductName} ({p.Unit})</option>)}
            </select>
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Movement Type *</label>
            <select className="form-control" value={adjForm.adjustmentType} onChange={(e) => setAdjForm({ ...adjForm, adjustmentType: e.target.value })}>
              <option value="PURCHASE_RECEIPT">Purchase / Inward Receipt (+)</option>
              <option value="ADJUSTMENT_IN">Authorized Adjustment Increase (+)</option>
              <option value="ADJUSTMENT_OUT">Authorized Adjustment Deduction (-)</option>
            </select>
          </div>
          <div className="form-group mb-3">
            <label className="form-label">Quantity (MT / KL) *</label>
            <input type="number" step="0.001" min="0.001" className="form-control" required value={adjForm.quantityMT} onChange={(e) => setAdjForm({ ...adjForm, quantityMT: e.target.value })} />
          </div>
          <div className="form-group mb-4">
            <label className="form-label">Reason / Reference *</label>
            <textarea rows={2} className="form-control" required minLength={3} value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} />
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setAdjModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Apply Stock Movement</button>
          </div>
        </form>
      </Modal>}
    </div>
  );
}
