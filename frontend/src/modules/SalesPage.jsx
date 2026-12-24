import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Ban, CheckCircle2, Eye, FileText, Plus, Printer, RefreshCw, RotateCcw, Send, ShoppingCart, Trash2, Truck,
} from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import KpiCard from '../components/KpiCard';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatCurrency, formatDate, formatNumber, monthStartIso, todayIso } from '../utils/formatters';

const CASH_BANK_OPTIONS = [
  'Cash in Hand',
  'SBI Current Account',
  'HDFC Business Account',
  'IOB Saltworks Account',
];

const SALES_ACCOUNT_OPTIONS = [
  'Salt & Gypsum Sales A/c',
  'Industrial Salt Sales A/c',
  'Marine Gypsum Sales A/c',
];

function createEmptyRow(sites, products) {
  const defaultSite = sites[0] || null;
  const defaultProd = products[0] || null;
  return {
    rowKey: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    siteId: defaultSite ? String(defaultSite.SiteId) : '',
    siteName: defaultSite ? defaultSite.SiteName : '',
    productId: defaultProd ? String(defaultProd.ProductId) : '',
    quantityMT: '',
    sellingRate: defaultProd?.StandardRatePerMT ? String(defaultProd.StandardRatePerMT) : '',
  };
}

export default function SalesPage({ viewMode = 'bill' }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const canCreateSale = ['MANAGER', 'MD', 'ADMIN'].includes(user?.role);
  const activeView = viewMode === 'bill' && canCreateSale ? 'bill' : 'history';

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Master Reference Data
  const [customers, setCustomers] = useState([]);
  const [stockProducts, setStockProducts] = useState([]);
  const [sites, setSites] = useState([]);
  const [vehicles, setVehicles] = useState([]);

  // Sales Bill Header State
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [headerForm, setHeaderForm] = useState({
    invoiceDate: todayIso(),
    customerId: '',
    customerGSTIN: '',
    cashBankAccount: CASH_BANK_OPTIONS[0],
    salesAccount: SALES_ACCOUNT_OPTIONS[0],
    paymentMode: 'CASH',
    remarks: '',
  });

  // Inline Spreadsheet Rows (matching i-Rich Sales List)
  const [rows, setRows] = useState([]);

  // Transportation & Balance Cards
  const [transportForm, setTransportForm] = useState({
    vehicleId: '',
    lorryNumber: '',
    driverContact: '',
    lorrySet: '',
    lorryEmptyInCount: '0',
    stockLorryOutCount: '0',
    freightCharges: '',
    loadingCharges: '',
    unloadingPoint: '',
  });

  const [lorryEntries, setLorryEntries] = useState([]);

  const syncLorryEntries = (emptyCountVal, outCountVal) => {
    const total = Math.max(0, (parseInt(emptyCountVal || '0', 10) || 0) + (parseInt(outCountVal || '0', 10) || 0));
    setLorryEntries((prev) => {
      const next = [...prev];
      while (next.length < total) next.push({ lorryNumber: '', driverName: '', driverPhone: '' });
      return next.slice(0, total);
    });
  };
  const [previousBalance, setPreviousBalance] = useState(0);
  const [paymentForm, setPaymentForm] = useState({
    hidePrevBalanceInBill: false,
    advanceAmount: '',
    paidAmount: '',
    discountAmount: '',
  });

  // Sales History State
  const [historyRows, setHistoryRows] = useState([]);
  const [historySummary, setHistorySummary] = useState({});
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [histFilters, setHistFilters] = useState({
    search: '',
    customerId: '',
    startDate: monthStartIso(),
    endDate: todayIso(),
    status: '',
  });
  const [viewInvoice, setViewInvoice] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState('');

  // Pending Delivery Challans for Sales conversion
  const [pendingChallans, setPendingChallans] = useState([]);
  const [activeChallanModal, setActiveChallanModal] = useState(null);
  const [challanInvoiceDate, setChallanInvoiceDate] = useState(todayIso());
  const [challanPaymentMode, setChallanPaymentMode] = useState('CREDIT');
  const [convertingChallan, setConvertingChallan] = useState(false);

  const loadPendingChallans = useCallback(async () => {
    try {
      const res = await axiosClient.get('/trade/challans?status=CONFIRMED');
      setPendingChallans(res.data?.data || []);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (canCreateSale) loadPendingChallans();
  }, [canCreateSale, loadPendingChallans]);

  const handleConvertChallanToInvoice = async (e) => {
    e.preventDefault();
    if (!activeChallanModal) return;
    setConvertingChallan(true);
    try {
      const items = (activeChallanModal.items || []).map((it) => ({
        productId: Number(it.ProductId),
        quantityMT: Number(it.QuantityMT),
        sellingRate: Number(it.RatePerMT || 0),
      }));
      const invRes = await axiosClient.post('/sales/invoices', {
        invoiceDate: challanInvoiceDate || todayIso(),
        customerId: Number(activeChallanModal.CustomerId),
        paymentMode: challanPaymentMode,
        remarks: `From Delivery Challan ${activeChallanModal.ChallanNumber}${activeChallanModal.CustomerPoRef ? ` (PO: ${activeChallanModal.CustomerPoRef})` : ''}`,
        items,
      });
      const createdInv = invRes.data?.data;
      await axiosClient.patch(`/trade/challans/${activeChallanModal.ChallanId}/invoiced`, {
        salesInvoiceId: createdInv?.SalesInvoiceId || createdInv?.InvoiceId || null,
      });
      toast.success(`Invoice created from Challan ${activeChallanModal.ChallanNumber} and saved to Sales List.`);
      setActiveChallanModal(null);
      await loadPendingChallans();
      if (activeView === 'history') await loadHistory();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setConvertingChallan(false);
    }
  };

  const loadReferenceData = useCallback(async () => {
    try {
      const [cRes, stRes, sRes, vRes, nextRes] = await Promise.all([
        axiosClient.get('/customers?limit=200'),
        axiosClient.get('/sales/stock-availability'),
        axiosClient.get('/sites'),
        axiosClient.get('/vehicles?limit=100'),
        axiosClient.get(`/sales/next-invoice?invoiceDate=${todayIso()}`),
      ]);
      const custs = cRes.data?.data || [];
      const prods = stRes.data?.data || [];
      const siteList = sRes.data?.data || [];
      setCustomers(custs);
      setStockProducts(prods);
      setSites(siteList);
      setVehicles(vRes.data?.data || []);
      setInvoiceNumber(nextRes.data?.data?.invoiceNumber || '');

      setRows((prev) => (prev.length > 0 ? prev : [createEmptyRow(siteList, prods)]));
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  }, [toast]);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '15' });
      Object.entries(histFilters).forEach(([k, v]) => {
        if (v) params.set(k, v);
      });
      const res = await axiosClient.get(`/sales/invoices?${params.toString()}`);
      setHistoryRows(res.data?.data || []);
      setPagination(res.data?.pagination || null);
      setHistorySummary(res.data?.summary || {});
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [page, histFilters, toast]);

  useEffect(() => {
    loadReferenceData();
  }, [loadReferenceData]);

  useEffect(() => {
    if (activeView === 'history') {
      loadHistory();
    }
  }, [activeView, loadHistory]);

  const handleCustomerChange = async (customerId) => {
    const cust = customers.find((c) => String(c.CustomerId) === String(customerId));
    setHeaderForm((f) => ({
      ...f,
      customerId,
      customerGSTIN: cust?.GSTIN || '',
    }));
    if (cust?.Location && !transportForm.unloadingPoint) {
      setTransportForm((t) => ({ ...t, unloadingPoint: cust.Location }));
    }
    if (!customerId) {
      setPreviousBalance(0);
      return;
    }
    try {
      const res = await axiosClient.get(`/sales/customer-balance/${customerId}`);
      const d = res.data?.data;
      setPreviousBalance(Number(d?.PreviousBalance ?? d?.OutstandingBalance ?? 0));
      if (d?.GSTIN) {
        setHeaderForm((f) => ({ ...f, customerGSTIN: d.GSTIN }));
      }
    } catch {
      setPreviousBalance(0);
    }
  };

  const handleLorryChange = (val) => {
    const matched = vehicles.find((v) => v.VehicleNumber.toLowerCase() === val.trim().toLowerCase());
    setTransportForm((t) => ({
      ...t,
      lorryNumber: val.toUpperCase(),
      vehicleId: matched ? String(matched.VehicleId) : '',
      driverContact: matched?.DriverPhone || t.driverContact,
    }));
  };

  const updateRowField = (idx, field, val) => {
    setRows((prev) => prev.map((row, i) => {
      if (i !== idx) return row;
      if (field === 'siteId') {
        const s = sites.find((x) => String(x.SiteId) === String(val));
        return { ...row, siteId: val, siteName: s ? s.SiteName : row.siteName };
      }
      if (field === 'productId') {
        const p = stockProducts.find((x) => String(x.ProductId) === String(val));
        return {
          ...row,
          productId: val,
          sellingRate: p?.StandardRatePerMT ? String(p.StandardRatePerMT) : row.sellingRate,
        };
      }
      return { ...row, [field]: val };
    }));
  };

  const handleAddRow = () => {
    setRows((prev) => [...prev, createEmptyRow(sites, stockProducts)]);
  };

  const handleDeleteRow = (idx) => {
    setRows((prev) => {
      if (prev.length <= 1) return [createEmptyRow(sites, stockProducts)];
      return prev.filter((_, i) => i !== idx);
    });
  };

  // Enrich rows with product info & calculations
  const computedRows = useMemo(() => rows.map((row, idx) => {
    const prod = stockProducts.find((p) => String(p.ProductId) === String(row.productId)) || null;
    const qty = Number(row.quantityMT || 0);
    const rate = Number(row.sellingRate || 0);
    const productAmount = Number(((qty > 0 ? qty : 0) * (rate >= 0 ? rate : 0)).toFixed(2));
    const gstPct = Number(prod?.GstRatePct || 0);
    const gstAmount = Number(((productAmount * gstPct) / 100).toFixed(2));
    return {
      ...row,
      serialNumber: idx + 1,
      prod,
      productCode: prod?.ProductCode || '',
      productName: prod?.ProductName || '',
      unit: prod?.Unit || 'MT',
      availableStockMT: Number(prod?.AvailableStockMT || 0),
      productAmount,
      gstPct,
      gstAmount,
    };
  }), [rows, stockProducts]);

  const summary = useMemo(() => {
    const totalQuantityMT = computedRows.reduce((s, r) => s + Math.max(0, Number(r.quantityMT || 0)), 0);
    const totalProductAmount = computedRows.reduce((s, r) => s + r.productAmount, 0);
    const rawGst = computedRows.reduce((s, r) => s + r.gstAmount, 0);
    const freight = Math.max(0, Number(transportForm.freightCharges || 0));
    const loadingC = Math.max(0, Number(transportForm.loadingCharges || 0));
    const discount = Math.max(0, Number(paymentForm.discountAmount || 0));
    const preDiscount = totalProductAmount + freight + loadingC;
    const discountFactor = totalProductAmount > 0
      ? Math.max(0, (totalProductAmount - Math.min(discount, totalProductAmount)) / totalProductAmount)
      : 1;
    const gstAmount = Number((rawGst * discountFactor).toFixed(2));
    const netAmount = Number((Math.max(0, preDiscount - discount) + gstAmount).toFixed(2));
    const advance = Math.max(0, Number(paymentForm.advanceAmount || 0));
    const paid = Math.max(0, Number(paymentForm.paidAmount || 0));
    const outstandingBalance = Number((Number(previousBalance || 0) + netAmount - advance - paid).toFixed(2));

    return {
      totalQuantityMT: Number(totalQuantityMT.toFixed(3)),
      totalProductAmount: Number(totalProductAmount.toFixed(2)),
      freightCharges: Number(freight.toFixed(2)),
      loadingCharges: Number(loadingC.toFixed(2)),
      discountAmount: Number(discount.toFixed(2)),
      gstAmount,
      netAmount,
      previousBalance: Number(Number(previousBalance || 0).toFixed(2)),
      advanceAmount: Number(advance.toFixed(2)),
      paidAmount: Number(paid.toFixed(2)),
      outstandingBalance,
    };
  }, [computedRows, transportForm.freightCharges, transportForm.loadingCharges, paymentForm, previousBalance]);

  const handleClearBill = async () => {
    setHeaderForm({
      invoiceDate: todayIso(),
      customerId: '',
      customerGSTIN: '',
      cashBankAccount: CASH_BANK_OPTIONS[0],
      salesAccount: SALES_ACCOUNT_OPTIONS[0],
      paymentMode: 'CASH',
      remarks: '',
    });
    setRows([createEmptyRow(sites, stockProducts)]);
    setTransportForm({
      vehicleId: '',
      lorryNumber: '',
      driverContact: '',
      lorrySet: '',
      lorryEmptyInCount: '0',
      stockLorryOutCount: '0',
      freightCharges: '',
      loadingCharges: '',
      unloadingPoint: '',
    });
    setPreviousBalance(0);
    setPaymentForm({
      hidePrevBalanceInBill: false,
      advanceAmount: '',
      paidAmount: '',
      discountAmount: '',
    });
    await loadReferenceData();
  };

  const handlePrintPdf = async (invoiceId, invNo) => {
    try {
      const res = await axiosClient.get(`/sales/invoices/${invoiceId}/pdf`, { responseType: 'blob' });
      const blobUrl = window.URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
      const win = window.open(blobUrl, '_blank');
      if (!win) {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = `${invNo || 'SalesInvoice'}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      setTimeout(() => window.URL.revokeObjectURL(blobUrl), 60000);
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleOpenInvoiceView = async (invoiceId) => {
    try {
      const res = await axiosClient.get(`/sales/invoices/${invoiceId}`);
      setViewInvoice(res.data?.data || null);
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleSubmitBill = async (e) => {
    e.preventDefault();
    if (!canCreateSale || submitting) return;
    if (!headerForm.customerId) {
      toast.error('Please select Customer.');
      return;
    }

    const validItems = computedRows.filter((r) => Number(r.quantityMT) > 0);
    if (validItems.length === 0) {
      toast.error('Please enter Quantity (MT) for at least one product row.');
      return;
    }

    for (const row of validItems) {
      if (!row.siteName || !row.productId) {
        toast.error(`Row ${row.serialNumber}: Site Name and Product are required.`);
        return;
      }
      if (Number(row.sellingRate) < 0) {
        toast.error(`Row ${row.serialNumber}: Rate cannot be negative.`);
        return;
      }
    }

    // Aggregate per product and verify available stock
    const qtyByProd = {};
    for (const r of validItems) {
      qtyByProd[r.productId] = (qtyByProd[r.productId] || 0) + Number(r.quantityMT);
    }
    for (const [pid, qtySum] of Object.entries(qtyByProd)) {
      const prod = stockProducts.find((p) => String(p.ProductId) === String(pid));
      if (prod && qtySum > Number(prod.AvailableStockMT || 0)) {
        toast.error(`Insufficient stock for ${prod.ProductName}: requested ${formatNumber(qtySum, 3)} ${prod.Unit}, available ${formatNumber(prod.AvailableStockMT, 3)} ${prod.Unit}`);
        return;
      }
    }

    if (summary.discountAmount > summary.totalProductAmount + summary.freightCharges + summary.loadingCharges) {
      toast.error('Discount cannot exceed subtotal.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await axiosClient.post('/sales/invoices', {
        invoiceDate: headerForm.invoiceDate,
        customerId: Number(headerForm.customerId),
        customerGSTIN: headerForm.customerGSTIN.trim() || null,
        siteName: validItems[0].siteName,
        cashBankAccount: headerForm.cashBankAccount,
        salesAccount: headerForm.salesAccount,
        paymentMode: headerForm.paymentMode,
        lorryNumber: transportForm.lorryNumber.trim() || null,
        driverContact: transportForm.driverContact.trim() || null,
        lorrySet: transportForm.lorrySet.trim() || null,
        lorryEmptyInCount: Math.max(0, parseInt(transportForm.lorryEmptyInCount || '0', 10) || 0),
        stockLorryOutCount: Math.max(0, parseInt(transportForm.stockLorryOutCount || '0', 10) || 0),
        unloadingPoint: transportForm.unloadingPoint.trim() || null,
        freightCharges: summary.freightCharges,
        loadingCharges: summary.loadingCharges,
        discountAmount: summary.discountAmount,
        hidePrevBalanceInBill: Boolean(paymentForm.hidePrevBalanceInBill),
        advanceAmount: summary.advanceAmount,
        paidAmount: summary.paidAmount,
        remarks: headerForm.remarks.trim() || null,
        items: validItems.map((it) => ({
          siteId: it.siteId ? Number(it.siteId) : null,
          siteName: it.siteName,
          productId: Number(it.productId),
          quantityMT: Number(it.quantityMT),
          sellingRate: Number(it.sellingRate || 0),
        })),
      });
      const created = res.data?.data;
      toast.success(`Sales Invoice ${created?.InvoiceNumber || ''} saved! Stock & Customer balance updated.`);
      await handleClearBill();
      if (created?.SalesInvoiceId) {
        await handleOpenInvoiceView(created.SalesInvoiceId);
      }
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelInvoice = async (e) => {
    e.preventDefault();
    if (!cancelTarget) return;
    try {
      await axiosClient.post(`/sales/invoices/${cancelTarget.SalesInvoiceId}/cancel`, {
        reason: cancelReason.trim() || 'Cancelled by office staff',
      });
      toast.success(`Invoice ${cancelTarget.InvoiceNumber} cancelled & stock restored.`);
      setCancelTarget(null);
      setCancelReason('');
      loadReferenceData();
      loadHistory();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <div>
      <PageHeader
        title={activeView === 'bill' ? 'Sales Bill' : 'Sales History & Invoices'}
        subtitle={activeView === 'bill'
          ? 'Fast multi-product Salt & Gypsum billing — auto deducts stock & updates customer balance'
          : 'Search, filter, view, and print previous sales invoices'}
        actions={
          <div className="flex-gap">
            {activeView === 'bill' ? (
              <Link to="/sales/history" className="btn btn-outline btn-sm">
                <FileText size={14} /> Open Sales History
              </Link>
            ) : canCreateSale && (
              <Link to="/sales/bill" className="btn btn-teal btn-sm">
                <Plus size={14} /> New Sales Bill
              </Link>
            )}
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => (activeView === 'bill' ? loadReferenceData() : loadHistory())}
            >
              <RefreshCw size={14} /> Refresh
            </button>
          </div>
        }
      />

      {canCreateSale && pendingChallans.length > 0 && (
        <div className="card mb-4">
          <div className="card-header">
            <span className="card-title"><Truck size={15} /> Delivery Challans Ready for Invoice ({pendingChallans.length})</span>
          </div>
          <div className="dash-table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Challan No</th>
                  <th>Date</th>
                  <th>Customer</th>
                  <th>PO Ref</th>
                  <th style={{ textAlign: 'right' }}>Total (MT)</th>
                  <th style={{ textAlign: 'right' }}>Cost Total</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {pendingChallans.map((dc) => (
                  <tr key={dc.ChallanId}>
                    <td><strong>{dc.ChallanNumber}</strong></td>
                    <td>{formatDate(dc.ChallanDate)}</td>
                    <td>{dc.CustomerName}</td>
                    <td>{dc.CustomerPoRef || '—'}</td>
                    <td style={{ textAlign: 'right' }}><strong>{formatNumber(dc.TotalQuantityMT, 3)}</strong></td>
                    <td style={{ textAlign: 'right' }}>{formatCurrency(dc.TotalCost)}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="btn btn-teal btn-sm"
                        onClick={() => {
                          setChallanInvoiceDate(todayIso());
                          setChallanPaymentMode('CREDIT');
                          setActiveChallanModal(dc);
                        }}
                      >
                        <CheckCircle2 size={13} /> Challan OK
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeView === 'bill' ? (
        <form onSubmit={handleSubmitBill} className="irich-sales-card">
          {/* Compact Top Invoice / Customer Strip */}
          <div className="irich-header-bar">
            <div className="form-group">
              <label className="form-label">Invoice #</label>
              <input className="form-control" readOnly value={invoiceNumber} />
            </div>
            <div className="form-group">
              <label className="form-label">Date *</label>
              <input
                type="date"
                required
                className="form-control"
                value={headerForm.invoiceDate}
                onChange={(e) => setHeaderForm({ ...headerForm, invoiceDate: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label className="form-label">Customer *</label>
              <select
                required
                className="form-control"
                value={headerForm.customerId}
                onChange={(e) => handleCustomerChange(e.target.value)}
              >
                <option value="">Select Customer</option>
                {customers.map((c) => (
                  <option key={c.CustomerId} value={c.CustomerId}>
                    {c.CustomerName} ({c.Location})
                  </option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">GSTIN</label>
              <input
                className="form-control"
                placeholder="Customer GSTIN"
                value={headerForm.customerGSTIN}
                onChange={(e) => setHeaderForm({ ...headerForm, customerGSTIN: e.target.value.toUpperCase() })}
              />
            </div>
            <div className="form-group">
              <label className="form-label">Cash / Bank A/c</label>
              <select
                className="form-control"
                value={headerForm.cashBankAccount}
                onChange={(e) => setHeaderForm({ ...headerForm, cashBankAccount: e.target.value })}
              >
                {CASH_BANK_OPTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Sales A/c &amp; Mode</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <select
                  className="form-control"
                  value={headerForm.salesAccount}
                  onChange={(e) => setHeaderForm({ ...headerForm, salesAccount: e.target.value })}
                >
                  {SALES_ACCOUNT_OPTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
                <select
                  className="form-control"
                  style={{ width: 92 }}
                  value={headerForm.paymentMode}
                  onChange={(e) => setHeaderForm({ ...headerForm, paymentMode: e.target.value })}
                >
                  <option value="CASH">Cash</option>
                  <option value="BANK">Bank</option>
                  <option value="UPI">UPI</option>
                </select>
              </div>
            </div>
          </div>

          {/* Live Stock Strip */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            <strong style={{ fontSize: 15, color: '#0f172a' }}>Sales List</strong>
            <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
              {stockProducts.map((p) => (
                <span
                  key={p.ProductId}
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    padding: '3px 10px',
                    borderRadius: 999,
                    background: Number(p.AvailableStockMT) > 0 ? '#f0fdf4' : '#fef2f2',
                    color: Number(p.AvailableStockMT) > 0 ? '#166534' : '#991b1b',
                    border: `1px solid ${Number(p.AvailableStockMT) > 0 ? '#86efac' : '#fca5a5'}`,
                  }}
                >
                  {p.ProductName} Avail: {formatNumber(p.AvailableStockMT, 3)} {p.Unit}
                </span>
              ))}
              <button type="button" className="btn btn-outline btn-sm" onClick={handleAddRow}>
                <Plus size={13} /> Add Row
              </button>
            </div>
          </div>

          {/* i-Rich Inline Editable Sales List Table */}
          <div className="table-wrap">
            <table className="irich-list-table">
              <thead>
                <tr>
                  <th style={{ width: 48 }}>S.No</th>
                  <th>Site Name</th>
                  <th style={{ width: 110 }}>Code</th>
                  <th>Product</th>
                  <th style={{ width: 64 }}>Unit</th>
                  <th style={{ width: 115 }}>Qty (MT)</th>
                  <th style={{ width: 120 }}>Rate (₹/MT)</th>
                  <th style={{ width: 120, textAlign: 'right' }}>Total</th>
                  <th style={{ width: 78, textAlign: 'center' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {computedRows.map((r, idx) => (
                  <tr key={r.rowKey}>
                    <td><strong>{r.serialNumber}</strong></td>
                    <td>
                      <select
                        className="form-control"
                        value={r.siteId}
                        onChange={(e) => updateRowField(idx, 'siteId', e.target.value)}
                      >
                        {sites.map((s) => (
                          <option key={s.SiteId} value={s.SiteId}>{s.SiteName}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input className="form-control" readOnly value={r.productCode} />
                    </td>
                    <td>
                      <select
                        className="form-control"
                        value={r.productId}
                        onChange={(e) => updateRowField(idx, 'productId', e.target.value)}
                      >
                        {stockProducts.map((p) => (
                          <option key={p.ProductId} value={p.ProductId}>{p.ProductName}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input className="form-control" readOnly value={r.unit} />
                    </td>
                    <td>
                      <input
                        type="number"
                        step="0.001"
                        min="0"
                        className="form-control"
                        placeholder="Qty"
                        value={r.quantityMT}
                        onChange={(e) => updateRowField(idx, 'quantityMT', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        className="form-control"
                        placeholder="Rate"
                        value={r.sellingRate}
                        onChange={(e) => updateRowField(idx, 'sellingRate', e.target.value)}
                      />
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>
                      {formatCurrency(r.productAmount)}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <div className="flex-gap" style={{ justifyContent: 'center' }}>
                        <button type="button" className="btn btn-outline btn-sm" onClick={handleAddRow} title="Add row">
                          <Plus size={13} />
                        </button>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => handleDeleteRow(idx)} title="Delete row">
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* i-Rich Box Card Grid Matching Attached Screenshot */}
          <div className="irich-box-grid">
            {/* Row 1 Col 1: Lorry Number */}
            <div className="irich-field-box">
              <label className="irich-field-label">Lorry Number</label>
              <input
                list="fleet-vehicles-list"
                className="irich-field-input"
                placeholder="Enter Lorry Number"
                value={transportForm.lorryNumber}
                onChange={(e) => handleLorryChange(e.target.value)}
              />
              <datalist id="fleet-vehicles-list">
                {vehicles.map((v) => <option key={v.VehicleId} value={v.VehicleNumber}>{v.DriverName}</option>)}
              </datalist>
            </div>

            {/* Row 1 Col 2: Freight Charges */}
            <div className="irich-field-box">
              <label className="irich-field-label">Freight Charges</label>
              <input
                type="number"
                min="0"
                step="0.01"
                className="irich-field-input"
                placeholder="0.00"
                value={transportForm.freightCharges}
                onChange={(e) => setTransportForm({ ...transportForm, freightCharges: e.target.value })}
              />
            </div>

            {/* Row 1 Col 3: PREVIOUS BALANCE + Hide in Sales Bill */}
            <div className="irich-field-box is-neutral">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="irich-field-label" style={{ marginBottom: 0 }}>PREVIOUS BALANCE</span>
                <strong>{previousBalance > 0 ? formatCurrency(previousBalance) : '-'}</strong>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#475569', marginTop: 8 }}>
                <input
                  type="checkbox"
                  checked={paymentForm.hidePrevBalanceInBill}
                  onChange={(e) => setPaymentForm({ ...paymentForm, hidePrevBalanceInBill: e.target.checked })}
                />
                Hide in Sales Bill
              </label>
            </div>

            {/* Right Summary Box (Row 1-2 Col 4): Total Amount, Freight/Loading/GST, Net Amount, Outstanding */}
            <div className="irich-summary-box">
              <div className="irich-summary-line">
                <span>Total Amount</span>
                <strong>{formatCurrency(summary.totalProductAmount)}</strong>
              </div>
              <div className="irich-summary-line">
                <span>Freight + Loading</span>
                <span>{formatCurrency(summary.freightCharges + summary.loadingCharges)}</span>
              </div>
              {summary.gstAmount > 0 && (
                <div className="irich-summary-line">
                  <span>GST</span>
                  <span>{formatCurrency(summary.gstAmount)}</span>
                </div>
              )}
              {summary.discountAmount > 0 && (
                <div className="irich-summary-line" style={{ color: '#166534' }}>
                  <span>Discount</span>
                  <span>- {formatCurrency(summary.discountAmount)}</span>
                </div>
              )}
              <div className="irich-summary-line is-net">
                <span>Net Amount</span>
                <span>{formatCurrency(summary.netAmount)}</span>
              </div>
              <div className="irich-summary-line" style={{ color: summary.outstandingBalance > 0 ? '#b45309' : '#166534', fontWeight: 700 }}>
                <span>Outstanding Balance</span>
                <span>{formatCurrency(summary.outstandingBalance)}</span>
              </div>
            </div>

            {/* Row 2 Col 1: Driver Contact No */}
            <div className="irich-field-box">
              <label className="irich-field-label">Driver Contact No</label>
              <input
                className="irich-field-input"
                placeholder="Driver phone"
                value={transportForm.driverContact}
                onChange={(e) => setTransportForm({ ...transportForm, driverContact: e.target.value })}
              />
            </div>

            {/* Row 2 Col 3: Loading Charges */}
            <div className="irich-field-box">
              <label className="irich-field-label">Loading Charges</label>
              <input
                type="number"
                min="0"
                step="0.01"
                className="irich-field-input"
                placeholder="0.00"
                value={transportForm.loadingCharges}
                onChange={(e) => setTransportForm({ ...transportForm, loadingCharges: e.target.value })}
              />
            </div>

            {/* Row 3 Col 1: Unloading Point */}
            <div className="irich-field-box">
              <label className="irich-field-label">Unloading Point</label>
              <input
                className="irich-field-input"
                placeholder="Unloading point"
                value={transportForm.unloadingPoint}
                onChange={(e) => setTransportForm({ ...transportForm, unloadingPoint: e.target.value })}
              />
            </div>

            {/* Row 3 Col 2: Advance Amount */}
            <div className="irich-field-box">
              <label className="irich-field-label">Advance Amount</label>
              <input
                type="number"
                min="0"
                step="0.01"
                className="irich-field-input"
                placeholder="0.00"
                value={paymentForm.advanceAmount}
                onChange={(e) => setPaymentForm({ ...paymentForm, advanceAmount: e.target.value })}
              />
            </div>

            {/* Row 3 Col 3: Paid Amount */}
            <div className="irich-field-box">
              <label className="irich-field-label">Paid Amount</label>
              <input
                type="number"
                min="0"
                step="0.01"
                className="irich-field-input"
                placeholder="0.00"
                value={paymentForm.paidAmount}
                onChange={(e) => setPaymentForm({ ...paymentForm, paidAmount: e.target.value })}
              />
            </div>

            {/* Row 3 Col 4: Discount / Previous Balance */}
            <div className="irich-field-box">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label className="irich-field-label" style={{ marginBottom: 0 }}>Discount (₹)</label>
                <span style={{ fontSize: 11, color: '#64748b' }}>Prev: {formatNumber(previousBalance, 2)}</span>
              </div>
              <input
                type="number"
                min="0"
                step="0.01"
                className="irich-field-input"
                placeholder="0.00"
                value={paymentForm.discountAmount}
                onChange={(e) => setPaymentForm({ ...paymentForm, discountAmount: e.target.value })}
              />
            </div>

            {/* Row 4 Col 1: Lorry Empty In Count */}
            <div className="irich-field-box">
              <label className="irich-field-label">Lorry Empty In Count</label>
              <input
                type="number"
                min="0"
                step="1"
                className="irich-field-input"
                placeholder="0"
                value={transportForm.lorryEmptyInCount}
                onChange={(e) => {
                  const val = e.target.value;
                  setTransportForm({ ...transportForm, lorryEmptyInCount: val });
                  syncLorryEntries(val, transportForm.stockLorryOutCount);
                }}
              />
            </div>

            {/* Row 4 Col 2: Stock Lorry Out Count */}
            <div className="irich-field-box">
              <label className="irich-field-label">Stock Lorry Out Count</label>
              <input
                type="number"
                min="0"
                step="1"
                className="irich-field-input"
                placeholder="0"
                value={transportForm.stockLorryOutCount}
                onChange={(e) => {
                  const val = e.target.value;
                  setTransportForm({ ...transportForm, stockLorryOutCount: val });
                  syncLorryEntries(transportForm.lorryEmptyInCount, val);
                }}
              />
            </div>
          </div>

          {lorryEntries.length > 0 && (
            <div className="card mt-3" style={{ padding: 12 }}>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>
                Lorry Details ({lorryEntries.length} Lorry Entry Form{lorryEntries.length > 1 ? 's' : ''})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {lorryEntries.map((le, idx) => (
                  <div key={idx} className="form-grid">
                    <div className="form-group">
                      <label className="form-label">Lorry #{idx + 1} Number</label>
                      <input
                        className="form-control"
                        placeholder="TN-69-XX-0000"
                        value={le.lorryNumber}
                        onChange={(e) => setLorryEntries((arr) => arr.map((x, i) => (i === idx ? { ...x, lorryNumber: e.target.value.toUpperCase() } : x)))}
                      />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Driver Name</label>
                      <input
                        className="form-control"
                        placeholder="Driver name"
                        value={le.driverName}
                        onChange={(e) => setLorryEntries((arr) => arr.map((x, i) => (i === idx ? { ...x, driverName: e.target.value } : x)))}
                      />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Driver Contact Number</label>
                      <input
                        className="form-control"
                        placeholder="Phone number"
                        value={le.driverPhone}
                        onChange={(e) => setLorryEntries((arr) => arr.map((x, i) => (i === idx ? { ...x, driverPhone: e.target.value } : x)))}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Remarks & Submit / Clear Bar */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginTop: 18 }}>
            <input
              className="form-control"
              style={{ maxWidth: 420 }}
              placeholder="Remarks (optional)..."
              value={headerForm.remarks}
              onChange={(e) => setHeaderForm({ ...headerForm, remarks: e.target.value })}
            />
            <div className="flex-gap">
              <button
                type="button"
                className="btn btn-primary"
                style={{ minWidth: 115, borderRadius: 10 }}
                onClick={handleClearBill}
                disabled={submitting}
              >
                <RotateCcw size={14} /> Clear
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                style={{ minWidth: 130, borderRadius: 10, background: '#1d4ed8', borderColor: '#1d4ed8' }}
                disabled={submitting}
              >
                <Send size={14} /> {submitting ? 'Saving...' : 'Submit'}
              </button>
            </div>
          </div>
        </form>
      ) : (
        /* Separate Sales History & Invoices Page */
        <div className="space-y-4">

          <div className="card">
            <div className="card-body">
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">Search (Invoice / Customer / Site / Lorry)</label>
                  <input
                    className="form-control"
                    placeholder="Search invoice..."
                    value={histFilters.search}
                    onChange={(e) => { setPage(1); setHistFilters({ ...histFilters, search: e.target.value }); }}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Customer</label>
                  <select
                    className="form-control"
                    value={histFilters.customerId}
                    onChange={(e) => { setPage(1); setHistFilters({ ...histFilters, customerId: e.target.value }); }}
                  >
                    <option value="">All Customers</option>
                    {customers.map((c) => <option key={c.CustomerId} value={c.CustomerId}>{c.CustomerName}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Start Date</label>
                  <input
                    type="date"
                    className="form-control"
                    value={histFilters.startDate}
                    onChange={(e) => { setPage(1); setHistFilters({ ...histFilters, startDate: e.target.value }); }}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">End Date</label>
                  <input
                    type="date"
                    className="form-control"
                    value={histFilters.endDate}
                    onChange={(e) => { setPage(1); setHistFilters({ ...histFilters, endDate: e.target.value }); }}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <span className="card-title">Sales History &amp; Invoices</span>
            </div>
            <DataTable
              keyField="SalesInvoiceId"
              loading={loading}
              rows={historyRows}
              pagination={pagination}
              onPageChange={setPage}
              emptyMessage="No sales invoices found for selected filters."
              columns={[
                { key: 'InvoiceNumber', label: 'Invoice #', render: (r) => <strong>{r.InvoiceNumber}</strong> },
                { key: 'InvoiceDate', label: 'Date', render: (r) => formatDate(r.InvoiceDate) },
                { key: 'CustomerName', label: 'Customer / Site', render: (r) => `${r.CustomerName}${r.SiteName ? ` · ${r.SiteName}` : ''}` },
                { key: 'ProductDetails', label: 'Product Details', render: (r) => r.ProductDetails || '-' },
                { key: 'LorryEmptyInCount', label: 'Empty In', align: 'right', render: (r) => r.LorryEmptyInCount ?? 0 },
                { key: 'StockLorryOutCount', label: 'Stock Out', align: 'right', render: (r) => r.StockLorryOutCount ?? 0 },
                { key: 'TotalQuantityMT', label: 'Qty (MT)', align: 'right', render: (r) => formatNumber(r.TotalQuantityMT, 3) },
                {
                  key: 'PerMT',
                  label: 'Per MT',
                  align: 'right',
                  render: (r) => {
                    const qty = Number(r.TotalQuantityMT || 0);
                    const total = Number(r.GrandTotal || 0);
                    return qty > 0 ? formatCurrency(total / qty) : '-';
                  },
                },
                { key: 'GrandTotal', label: 'Grand Total', align: 'right', render: (r) => <strong>{formatCurrency(r.GrandTotal)}</strong> },
                { key: 'PaidAmount', label: 'Paid', align: 'right', render: (r) => formatCurrency(Number(r.AdvanceAmount || 0) + Number(r.PaidAmount || 0)) },
                { key: 'OutstandingBalance', label: 'Outstanding', align: 'right', render: (r) => <strong>{formatCurrency(r.OutstandingBalance)}</strong> },
                { key: 'InvoiceStatus', label: 'Status', render: (r) => <StatusBadge status={r.InvoiceStatus} /> },
                {
                  key: 'actions',
                  label: 'Actions',
                  render: (r) => (
                    <div className="flex-gap">
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => handleOpenInvoiceView(r.SalesInvoiceId)} title="View Invoice">
                        <Eye size={13} />
                      </button>
                      <button type="button" className="btn btn-teal btn-sm" onClick={() => handlePrintPdf(r.SalesInvoiceId, r.InvoiceNumber)} title="Print PDF Invoice">
                        <Printer size={13} /> PDF
                      </button>
                      {canCreateSale && r.InvoiceStatus !== 'CANCELLED' && (
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => setCancelTarget(r)} title="Cancel & Restore Stock">
                          Cancel
                        </button>
                      )}
                    </div>
                  ),
                },
              ]}
            />
          </div>
        </div>
      )}

      {/* Invoice View & Print Modal */}
      <Modal
        isOpen={Boolean(viewInvoice)}
        onClose={() => setViewInvoice(null)}
        title={viewInvoice ? `Sales Invoice — ${viewInvoice.InvoiceNumber}` : 'Sales Invoice'}
        wide
      >
        {viewInvoice && (
          <div className="space-y-4">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, padding: 12, borderRadius: 8, background: 'var(--color-bg)', border: '1px solid var(--color-border)', fontSize: 13 }}>
              <div><strong>Customer:</strong> {viewInvoice.CustomerName}</div>
              <div><strong>Date:</strong> {formatDate(viewInvoice.InvoiceDate)}</div>
              <div><strong>GSTIN:</strong> {viewInvoice.CustomerGSTIN || 'N/A'}</div>
              <div><strong>Cash/Bank A/c:</strong> {viewInvoice.CashBankAccount || '-'} ({viewInvoice.PaymentMode})</div>
              <div><strong>Lorry:</strong> {viewInvoice.LorryNumber || '-'} · Driver: {viewInvoice.DriverContact || '-'}</div>
              <div><strong>Empty In / Stock Out:</strong> {viewInvoice.LorryEmptyInCount ?? 0} / {viewInvoice.StockLorryOutCount ?? 0}</div>
              <div><strong>Unloading:</strong> {viewInvoice.UnloadingPoint || '-'}</div>
            </div>

            <DataTable
              keyField="ItemId"
              rows={viewInvoice.items || []}
              columns={[
                { key: 'SerialNumber', label: 'S.No' },
                { key: 'SiteName', label: 'Site Name' },
                { key: 'ProductCode', label: 'Code' },
                { key: 'ProductName', label: 'Product' },
                { key: 'QuantityMT', label: 'Qty (MT)', align: 'right', render: (r) => formatNumber(r.QuantityMT, 3) },
                { key: 'SellingRate', label: 'Rate', align: 'right', render: (r) => formatCurrency(r.SellingRate) },
                { key: 'GstAmount', label: 'GST', align: 'right', render: (r) => formatCurrency(r.GstAmount) },
                { key: 'LineTotal', label: 'Line Total', align: 'right', render: (r) => <strong>{formatCurrency(r.LineTotal)}</strong> },
              ]}
            />

            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, padding: 12, borderRadius: 8, background: 'var(--color-bg)', border: '1px solid var(--color-border)', fontSize: 13 }}>
              <span>Products: <strong>{formatCurrency(viewInvoice.TotalProductAmount)}</strong></span>
              <span>Freight + Loading: <strong>{formatCurrency(Number(viewInvoice.FreightCharges || 0) + Number(viewInvoice.LoadingCharges || 0))}</strong></span>
              <span>Net Amount: <strong>{formatCurrency(viewInvoice.GrandTotal)}</strong></span>
              {!viewInvoice.HidePrevBalanceInBill && <span>Prev Bal: <strong>{formatCurrency(viewInvoice.PreviousBalance)}</strong></span>}
              <span>Paid + Adv: <strong>{formatCurrency(Number(viewInvoice.AdvanceAmount || 0) + Number(viewInvoice.PaidAmount || 0))}</strong></span>
              <span>Outstanding: <strong>{formatCurrency(viewInvoice.OutstandingBalance)}</strong></span>
            </div>

            <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" onClick={() => setViewInvoice(null)}>Close</button>
              <button type="button" className="btn btn-primary" onClick={() => handlePrintPdf(viewInvoice.SalesInvoiceId, viewInvoice.InvoiceNumber)}>
                <Printer size={14} /> Print / Download PDF
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Cancel Invoice Modal */}
      <Modal
        isOpen={Boolean(cancelTarget)}
        onClose={() => { setCancelTarget(null); setCancelReason(''); }}
        title={`Cancel Sales Invoice — ${cancelTarget?.InvoiceNumber || ''}`}
        narrow
      >
        <form onSubmit={handleCancelInvoice} className="space-y-3">
          <p style={{ fontSize: 13, margin: 0 }}>
            Cancelling this invoice will automatically restore sold quantities to Central Stock and revert the customer balance impact.
          </p>
          <div className="form-group">
            <label className="form-label">Cancellation Reason *</label>
            <input
              required
              minLength={3}
              className="form-control"
              placeholder="Reason for cancellation"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setCancelTarget(null)}>Close</button>
            <button type="submit" className="btn btn-danger">Confirm Cancellation</button>
          </div>
        </form>
      </Modal>

      {/* Convert Delivery Challan to Sales Invoice Popup */}
      <Modal
        isOpen={Boolean(activeChallanModal)}
        onClose={() => setActiveChallanModal(null)}
        title={`Invoice Sales Form — ${activeChallanModal?.ChallanNumber || ''}`}
        wide
      >
        {activeChallanModal && (
          <form onSubmit={handleConvertChallanToInvoice} className="space-y-4">
            <div className="form-grid">
              <div className="form-group">
                <label className="form-label">Customer</label>
                <input type="text" readOnly className="form-control" style={{ background: '#f8fafc', fontWeight: 700 }} value={activeChallanModal.CustomerName} />
              </div>
              <div className="form-group">
                <label className="form-label">Invoice Date *</label>
                <input type="date" required className="form-control" value={challanInvoiceDate} onChange={(e) => setChallanInvoiceDate(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">Payment Mode</label>
                <select className="form-control" value={challanPaymentMode} onChange={(e) => setChallanPaymentMode(e.target.value)}>
                  <option value="CASH">CASH</option>
                  <option value="CREDIT">CREDIT</option>
                  <option value="BANK">BANK</option>
                  <option value="UPI">UPI</option>
                </select>
              </div>
            </div>

            <table className="data-table">
              <thead>
                <tr>
                  <th>S.No.</th>
                  <th>Product</th>
                  <th style={{ textAlign: 'right' }}>Qty (MT)</th>
                  <th style={{ textAlign: 'right' }}>Rate</th>
                  <th style={{ textAlign: 'right' }}>Total</th>
                </tr>
              </thead>
              <tbody>
                {(activeChallanModal.items || []).map((it, idx) => (
                  <tr key={it.ChallanItemId || it.SerialNo || it.serialNo || idx}>
                    <td>{it.SerialNo ?? it.serialNo ?? idx + 1}</td>
                    <td>{it.ProductName ?? it.productName ?? '—'}</td>
                    <td style={{ textAlign: 'right' }}>{formatNumber(it.QuantityMT ?? it.quantityMT ?? 0, 3)}</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrency(it.RatePerMT ?? it.ratePerMT ?? 0)}</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrency(it.TotalCost ?? it.totalCost ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr style={{ background: '#f8fafc', fontWeight: 700 }}>
                  <td colSpan={2}>TOTAL</td>
                  <td style={{ textAlign: 'right' }}>{formatNumber(activeChallanModal.TotalQuantityMT, 3)} MT</td>
                  <td />
                  <td style={{ textAlign: 'right', color: '#0f766e' }}>{formatCurrency(activeChallanModal.TotalCost)}</td>
                </tr>
              </tfoot>
            </table>

            <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" onClick={() => setActiveChallanModal(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={convertingChallan}>
                <CheckCircle2 size={14} /> {convertingChallan ? 'Creating Invoice...' : 'Save Sales Invoice'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
