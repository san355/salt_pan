import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, FileDown, History, Plus, Printer, RefreshCw, Save, Trash2, Truck } from 'lucide-react';
import axiosClient, { API_BASE_URL, getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import sbmLogo from '../assets/logo.png';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatCurrency, formatDate, formatNumber, todayIso } from '../utils/formatters';

function emptyLine(products) {
  const first = products[0];
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    productId: first ? String(first.ProductId) : '',
    quantityMT: '',
    ratePerMT: first?.StandardRatePerMT ? String(first.StandardRatePerMT) : '0',
  };
}

export default function DeliveryChallanPage() {
  const { user } = useAuth();
  const { toast } = useToast();

  const [tab, setTab] = useState('create'); // 'create' | 'history'
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [challanNumber, setChallanNumber] = useState('');
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [historyRows, setHistoryRows] = useState([]);
  const [printChallan, setPrintChallan] = useState(null);

  const [histCustomer, setHistCustomer] = useState('');
  const [histStart, setHistStart] = useState('');
  const [histEnd, setHistEnd] = useState('');

  const [form, setForm] = useState({
    challanDate: todayIso(),
    customerId: '',
    customerAddress: '',
    customerPoRef: '',
    remarks: '',
  });
  const [lines, setLines] = useState([]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const hParams = new URLSearchParams();
      if (histCustomer) hParams.set('customerId', histCustomer);
      if (histStart) hParams.set('startDate', histStart);
      if (histEnd) hParams.set('endDate', histEnd);

      const [numRes, cRes, pRes, hRes] = await Promise.all([
        axiosClient.get(`/trade/challans/next-number?date=${todayIso()}`),
        axiosClient.get('/customers?limit=200').catch(() => ({ data: { data: [] } })),
        axiosClient.get('/stock?scope=all').catch(() => axiosClient.get('/products?limit=100')).catch(() => ({ data: { data: [] } })),
        axiosClient.get(`/trade/challans?${hParams.toString()}`),
      ]);
      setChallanNumber(numRes.data?.data?.challanNumber || '');
      const custList = cRes.data?.data || [];
      const rawProds = pRes.data?.data || [];
      // Deduplicate by ProductId and keep only Salt & Gypsum products
      const pMap = new Map();
      for (const p of rawProds) {
        if (!p.ProductId) continue;
        const cat = String(p.Category || '').trim().toUpperCase();
        const name = String(p.ProductName || '').trim().toLowerCase();
        const isSaltOrGypsum = cat === 'SALT' || cat === 'GYPSUM' || name.includes('salt') || name.includes('gypsum');
        if (!isSaltOrGypsum) continue;
        if (!pMap.has(p.ProductId)) pMap.set(p.ProductId, p);
      }
      const prodList = Array.from(pMap.values());
      setCustomers(custList);
      setProducts(prodList);
      setHistoryRows(hRes.data?.data || []);
      setLines((prev) => (prev.length > 0 ? prev : (prodList.length > 0 ? [emptyLine(prodList)] : [])));
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [histCustomer, histStart, histEnd, toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const handleCustomerChange = (customerId) => {
    const found = customers.find((c) => String(c.CustomerId) === String(customerId));
    setForm((prev) => ({
      ...prev,
      customerId,
      customerAddress: found ? [found.Address, found.Location].filter(Boolean).join(', ') : '',
    }));
  };

  const totals = useMemo(() => {
    let totalQty = 0;
    let totalCost = 0;
    for (const l of lines) {
      const q = Number(l.quantityMT || 0);
      const r = Number(l.ratePerMT || 0);
      if (Number.isFinite(q) && q > 0) {
        totalQty += q;
        totalCost += q * (Number.isFinite(r) ? r : 0);
      }
    }
    return { totalQty: Number(totalQty.toFixed(3)), totalCost: Number(totalCost.toFixed(2)) };
  }, [lines]);

  const updateLine = (key, field, value) => {
    setLines((prev) => prev.map((l) => {
      if (l.key !== key) return l;
      if (field === 'productId') {
        const prod = products.find((p) => String(p.ProductId) === String(value));
        return {
          ...l,
          productId: value,
          ratePerMT: prod?.StandardRatePerMT != null ? String(prod.StandardRatePerMT) : l.ratePerMT,
        };
      }
      return { ...l, [field]: value };
    }));
  };

  const handleSave = async (status) => {
    if (!form.customerId) return toast.error('Please select a customer.');
    const validItems = lines
      .filter((l) => l.productId && Number(l.quantityMT) > 0)
      .map((l) => ({
        productId: Number(l.productId),
        quantityMT: Number(l.quantityMT),
        ratePerMT: Number(l.ratePerMT || 0),
      }));
    if (validItems.length === 0) return toast.error('Add at least one product with quantity > 0.');

    setSaving(true);
    try {
      const res = await axiosClient.post('/trade/challans', {
        challanDate: form.challanDate || todayIso(),
        customerId: Number(form.customerId),
        customerAddress: form.customerAddress.trim() || undefined,
        customerPoRef: form.customerPoRef.trim() || undefined,
        remarks: form.remarks.trim() || undefined,
        status,
        items: validItems,
      });
      toast.success(res.data?.message || 'Delivery Challan saved.');
      setPrintChallan(res.data?.data || null);
      setForm({ challanDate: todayIso(), customerId: '', customerAddress: '', customerPoRef: '', remarks: '' });
      setLines(products.length > 0 ? [emptyLine(products)] : []);
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirm = async (row) => {
    try {
      const res = await axiosClient.patch(`/trade/challans/${row.ChallanId}/confirm`);
      toast.success(res.data?.message || 'Challan confirmed.');
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const downloadPdf = async (challanId, number) => {
    try {
      const token = localStorage.getItem('sbm_access_token');
      const res = await fetch(`${API_BASE_URL}/trade/challans/${challanId}/pdf`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Failed to generate PDF');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${number || 'delivery-challan'}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err.message || 'PDF export failed');
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Delivery Challan"
        subtitle="Create multi-product A4 printable delivery challans linked to customer stock dispatch."
        actions={
          <div className="flex-gap">
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setTab(tab === 'create' ? 'history' : 'create')}>
              <History size={14} /> {tab === 'create' ? 'View History' : 'New Challan'}
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={loadData} disabled={loading}>
              <RefreshCw size={14} /> Refresh
            </button>
          </div>
        }
      />

      {tab === 'create' ? (
        <div className="card">
          <div className="card-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <img src={sbmLogo} alt="SBM Group" style={{ height: 34, width: 'auto' }} />
              <div>
                <div style={{ fontWeight: 800, fontSize: 15, color: '#0f2942' }}>SBM Group of Companies</div>
                <div style={{ fontSize: 11.5, color: '#64748b' }}>Delivery Challan Form — Printable A4</div>
              </div>
            </div>
            <strong style={{ color: '#b91c1c', fontSize: 14 }}>{challanNumber || 'Auto DC No'}</strong>
          </div>

          <div className="card-body space-y-4">
            <div className="form-grid">
              <div className="form-group">
                <label className="form-label">Challan Number (Auto)</label>
                <input type="text" readOnly className="form-control" value={challanNumber} style={{ background: '#f8fafc', fontWeight: 700 }} />
              </div>
              <div className="form-group">
                <label className="form-label">Challan Date *</label>
                <input type="date" className="form-control" value={form.challanDate} onChange={(e) => setForm({ ...form, challanDate: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Customer *</label>
                <select className="form-control" value={form.customerId} onChange={(e) => handleCustomerChange(e.target.value)}>
                  <option value="">-- Select Customer --</option>
                  {customers.map((c) => (
                    <option key={c.CustomerId} value={c.CustomerId}>{c.CustomerName} ({c.Location})</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Customer PO Reference No</label>
                <input type="text" className="form-control" placeholder="e.g. CPO-2026-102" value={form.customerPoRef} onChange={(e) => setForm({ ...form, customerPoRef: e.target.value })} />
              </div>
              <div className="form-group full">
                <label className="form-label">Customer Address</label>
                <input type="text" className="form-control" placeholder="Auto-filled from Customer Master" value={form.customerAddress} onChange={(e) => setForm({ ...form, customerAddress: e.target.value })} />
              </div>
            </div>

            {/* Product Entry Table */}
            <div style={{ overflowX: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: 60 }}>S.No.</th>
                    <th>Product Name</th>
                    <th style={{ width: 150, textAlign: 'right' }}>Available (MT)</th>
                    <th style={{ width: 160, textAlign: 'right' }}>Quantity (MT) *</th>
                    <th style={{ width: 150, textAlign: 'right' }}>Rate (₹/MT)</th>
                    <th style={{ width: 160, textAlign: 'right' }}>Cost Total (₹)</th>
                    <th style={{ width: 60 }} />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, idx) => {
                    const prod = products.find((p) => String(p.ProductId) === String(line.productId));
                    const avail = Number(prod?.ClosingStockMT ?? 0);
                    const lineTotal = (Number(line.quantityMT || 0) * Number(line.ratePerMT || 0));
                    return (
                      <tr key={line.key}>
                        <td><strong>{idx + 1}</strong></td>
                        <td>
                          <select className="form-control" value={line.productId} onChange={(e) => updateLine(line.key, 'productId', e.target.value)}>
                            {products.map((p) => (
                              <option key={p.ProductId} value={p.ProductId}>{p.ProductName}</option>
                            ))}
                          </select>
                        </td>
                        <td style={{ textAlign: 'right', color: avail <= 0 ? '#dc2626' : '#0f766e', fontWeight: 600 }}>
                          {formatNumber(avail, 3)}
                        </td>
                        <td>
                          <input type="number" step="0.001" min="0.001" className="form-control" style={{ textAlign: 'right' }} placeholder="0.000" value={line.quantityMT} onChange={(e) => updateLine(line.key, 'quantityMT', e.target.value)} />
                        </td>
                        <td>
                          <input type="number" step="0.01" min="0" className="form-control" style={{ textAlign: 'right' }} placeholder="0.00" value={line.ratePerMT} onChange={(e) => updateLine(line.key, 'ratePerMT', e.target.value)} />
                        </td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatCurrency(lineTotal)}</td>
                        <td style={{ textAlign: 'center' }}>
                          {lines.length > 1 && (
                            <button type="button" className="btn btn-danger btn-sm" onClick={() => setLines((prev) => prev.filter((x) => x.key !== line.key))}>
                              <Trash2 size={13} />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr style={{ background: '#f8fafc', fontWeight: 700 }}>
                    <td colSpan={3}>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => setLines((prev) => [...prev, emptyLine(products)])}>
                        <Plus size={13} /> Add Product Row
                      </button>
                    </td>
                    <td style={{ textAlign: 'right', color: '#0f2942' }}>{formatNumber(totals.totalQty, 3)} MT</td>
                    <td style={{ textAlign: 'right' }}>Total:</td>
                    <td style={{ textAlign: 'right', color: '#0f766e' }}>{formatCurrency(totals.totalCost)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="form-group">
              <label className="form-label">Remarks</label>
              <input type="text" className="form-control" placeholder="Dispatch / transport / lorry notes" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
            </div>

            <div className="flex-gap" style={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-outline" disabled={saving} onClick={() => handleSave('DRAFT')}>
                <Save size={14} /> Save Draft
              </button>
              <button type="button" className="btn btn-primary" disabled={saving} onClick={() => handleSave('CONFIRMED')}>
                <Truck size={14} /> {saving ? 'Saving...' : 'Save Challan & Dispatch Stock'}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
            <span className="card-title">Delivery Challan History ({historyRows.length})</span>
            <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
              <select className="form-control" style={{ width: 190 }} value={histCustomer} onChange={(e) => setHistCustomer(e.target.value)}>
                <option value="">All Customers</option>
                {customers.map((c) => <option key={c.CustomerId} value={c.CustomerId}>{c.CustomerName}</option>)}
              </select>
              <input type="date" className="form-control" style={{ width: 145 }} value={histStart} onChange={(e) => setHistStart(e.target.value)} />
              <input type="date" className="form-control" style={{ width: 145 }} value={histEnd} onChange={(e) => setHistEnd(e.target.value)} />
            </div>
          </div>
          <DataTable
            keyField="ChallanId"
            loading={loading}
            rows={historyRows}
            emptyMessage="No delivery challans found."
            columns={[
              { key: 'ChallanNumber', label: 'Challan No', render: (r) => <strong>{r.ChallanNumber}</strong> },
              { key: 'ChallanDate', label: 'Date', render: (r) => formatDate(r.ChallanDate) },
              { key: 'CustomerName', label: 'Customer' },
              { key: 'CustomerPoRef', label: 'PO Ref', render: (r) => r.CustomerPoRef || '—' },
              { key: 'TotalQuantityMT', label: 'Total (MT)', align: 'right', render: (r) => <strong>{formatNumber(r.TotalQuantityMT, 3)}</strong> },
              { key: 'TotalCost', label: 'Cost Total', align: 'right', render: (r) => formatCurrency(r.TotalCost) },
              { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
              {
                key: 'actions',
                label: 'Actions',
                render: (r) => (
                  <div className="flex-gap">
                    {r.Status === 'DRAFT' && (
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => handleConfirm(r)}>
                        <CheckCircle2 size={13} /> Confirm
                      </button>
                    )}
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setPrintChallan(r)}>
                      <Printer size={13} /> Print
                    </button>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => downloadPdf(r.ChallanId, r.ChallanNumber)}>
                      <FileDown size={13} /> PDF
                    </button>
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}

      {/* Printable A4 Delivery Challan Modal */}
      <Modal
        isOpen={!!printChallan}
        onClose={() => setPrintChallan(null)}
        title={`Delivery Challan — ${printChallan?.ChallanNumber || ''}`}
        wide
      >
        {printChallan && (
          <div className="space-y-4">
            <div style={{ padding: 28, border: '1px solid #cbd5e1', borderRadius: 8, background: '#fff' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '2px solid #0f2942', paddingBottom: 16, gap: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                  <img src={sbmLogo} alt="SBM Group" style={{ height: 46 }} />
                  <div>
                    <div style={{ fontWeight: 800, fontSize: 18, color: '#0f2942' }}>SBM GROUP OF COMPANIES</div>
                    <div style={{ fontSize: 12, color: '#475569', marginTop: 3 }}>Saltpan &amp; Marine Gypsum Operations • Tuticorin, Tamil Nadu</div>
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 15, fontWeight: 800, color: '#b91c1c' }}>DELIVERY CHALLAN</div>
                  <div style={{ fontSize: 13, fontWeight: 700, marginTop: 4 }}>{printChallan.ChallanNumber}</div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: 20, marginTop: 20, marginBottom: 20, fontSize: 13, lineHeight: 1.8 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div><strong>Customer:</strong> {printChallan.CustomerName}</div>
                  <div><strong>Address:</strong> {printChallan.CustomerAddress || '—'}</div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, textAlign: 'right' }}>
                  <div><strong>Date:</strong> {formatDate(printChallan.ChallanDate)}</div>
                  <div><strong>PO Reference:</strong> {printChallan.CustomerPoRef || '—'}</div>
                </div>
              </div>

              <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: '0 4px', marginTop: 12, fontSize: 13 }}>
                <thead>
                  <tr style={{ background: '#0f2942', color: '#ffffff' }}>
                    <th style={{ padding: '10px 14px', textAlign: 'left', width: 70 }}>S.No.</th>
                    <th style={{ padding: '10px 14px', textAlign: 'left' }}>Product Name</th>
                    <th style={{ padding: '10px 14px', textAlign: 'right', width: 140 }}>Quantity (MT)</th>
                    <th style={{ padding: '10px 14px', textAlign: 'right', width: 135 }}>Rate (₹/MT)</th>
                    <th style={{ padding: '10px 14px', textAlign: 'right', width: 145 }}>Cost Total</th>
                  </tr>
                </thead>
                <tbody>
                  {(printChallan.items || []).map((it, idx) => (
                    <tr key={it.ChallanItemId || it.SerialNo || it.serialNo || idx} style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '10px 14px', borderBottom: '1px solid #e2e8f0' }}>{it.SerialNo ?? it.serialNo ?? idx + 1}</td>
                      <td style={{ padding: '10px 14px', borderBottom: '1px solid #e2e8f0' }}>{it.ProductName ?? it.productName ?? '—'}</td>
                      <td style={{ padding: '10px 14px', borderBottom: '1px solid #e2e8f0', textAlign: 'right' }}>{formatNumber(it.QuantityMT ?? it.quantityMT ?? 0, 3)}</td>
                      <td style={{ padding: '10px 14px', borderBottom: '1px solid #e2e8f0', textAlign: 'right' }}>{formatCurrency(it.RatePerMT ?? it.ratePerMT ?? 0)}</td>
                      <td style={{ padding: '10px 14px', borderBottom: '1px solid #e2e8f0', textAlign: 'right', fontWeight: 600 }}>{formatCurrency(it.TotalCost ?? it.totalCost ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr style={{ background: '#f1f5f9', fontWeight: 700 }}>
                    <td colSpan={2} style={{ padding: '11px 14px' }}>TOTAL</td>
                    <td style={{ padding: '11px 14px', textAlign: 'right' }}>{formatNumber(printChallan.TotalQuantityMT, 3)} MT</td>
                    <td style={{ padding: '11px 14px' }} />
                    <td style={{ padding: '11px 14px', textAlign: 'right', color: '#0f766e' }}>{formatCurrency(printChallan.TotalCost)}</td>
                  </tr>
                </tfoot>
              </table>

              {printChallan.Remarks && (
                <div style={{ marginTop: 18, padding: '10px 12px', background: '#f8fafc', borderRadius: 6, border: '1px solid #e2e8f0', fontSize: 12.5 }}>
                  <strong>Remarks:</strong> {printChallan.Remarks}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 64, fontSize: 12.5, gap: 24 }}>
                <div style={{ borderTop: '1px solid #64748b', paddingTop: 8, width: 200, textAlign: 'center' }}>
                  Prepared By ({printChallan.PreparedByName || user?.fullName})
                </div>
                <div style={{ borderTop: '1px solid #64748b', paddingTop: 8, width: 200, textAlign: 'center' }}>
                  Received By (Signature)
                </div>
              </div>
            </div>

            <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" onClick={() => downloadPdf(printChallan.ChallanId, printChallan.ChallanNumber)}>
                <FileDown size={14} /> Export PDF
              </button>
              <button type="button" className="btn btn-primary" onClick={() => window.print()}>
                <Printer size={14} /> Print A4
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
