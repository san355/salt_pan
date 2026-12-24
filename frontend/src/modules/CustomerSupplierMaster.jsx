import { useCallback, useEffect, useState } from 'react';
import { Boxes, Building2, Edit3, Plus, Trash2, Users } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';

const EMPTY_CUSTOMER_FORM = {
  customerCode: '',
  customerName: '',
  contactPerson: '',
  phone: '',
  location: '',
  address: '',
  status: 'ACTIVE',
};

const EMPTY_SUPPLIER_FORM = {
  supplierCode: '',
  supplierName: '',
  contactPerson: '',
  phone: '',
  location: '',
  gstNumber: '',
  goodsSupplied: '',
  address: '',
  status: 'ACTIVE',
};

const EMPTY_PRODUCT_FORM = {
  productName: '',
  category: '',
};

export default function CustomerSupplierMaster() {
  const { toast } = useToast();
  const [subTab, setSubTab] = useState('customers');
  const [loading, setLoading] = useState(true);

  const [customers, setCustomers] = useState([]);
  const [custForm, setCustForm] = useState(EMPTY_CUSTOMER_FORM);
  const [editingCustId, setEditingCustId] = useState(null);
  const [savingCust, setSavingCust] = useState(false);

  const [suppliers, setSuppliers] = useState([]);
  const [supForm, setSupForm] = useState(EMPTY_SUPPLIER_FORM);
  const [editingSupId, setEditingSupId] = useState(null);
  const [savingSup, setSavingSup] = useState(false);

  const [products, setProducts] = useState([]);
  const [productCategories, setProductCategories] = useState([]);
  const [prodForm, setProdForm] = useState(EMPTY_PRODUCT_FORM);
  const [editingProdId, setEditingProdId] = useState(null);
  const [savingProd, setSavingProd] = useState(false);

  const [catModalOpen, setCatModalOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [savingCat, setSavingCat] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, sRes, pRes, catRes] = await Promise.all([
        axiosClient.get('/customers?limit=200&includeInactive=true').catch(() => ({ data: { data: [] } })),
        axiosClient.get('/suppliers?limit=200').catch(() => ({ data: { data: [] } })),
        axiosClient.get('/products?limit=200').catch(() => ({ data: { data: [] } })),
        axiosClient.get('/product-categories').catch(() => ({ data: { data: [] } })),
      ]);
      setCustomers(cRes.data?.data || []);
      setSuppliers(sRes.data?.data || []);
      setProducts(pRes.data?.data || []);
      const cats = catRes.data?.data || [];
      setProductCategories(cats);
      setProdForm((prev) => ({
        ...prev,
        category: prev.category || (cats[0]?.CategoryName || ''),
      }));
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // ── Customer Handlers ────────────────────────────────────
  const handleSaveCustomer = async (e) => {
    e.preventDefault();
    if (!custForm.customerCode.trim() || !custForm.customerName.trim() || !custForm.location.trim()) {
      return toast.error('Customer Code, Name, and Location are required.');
    }
    setSavingCust(true);
    try {
      const payload = {
        customerCode: custForm.customerCode.trim(),
        customerName: custForm.customerName.trim(),
        contactPerson: custForm.contactPerson.trim() || null,
        phone: custForm.phone.trim() || null,
        location: custForm.location.trim(),
        address: custForm.address.trim() || null,
        status: custForm.status || 'ACTIVE',
      };
      if (editingCustId) {
        await axiosClient.put(`/customers/${editingCustId}`, payload);
        toast.success('Customer updated.');
      } else {
        await axiosClient.post('/customers', payload);
        toast.success('Customer added.');
      }
      setEditingCustId(null);
      setCustForm(EMPTY_CUSTOMER_FORM);
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingCust(false);
    }
  };

  const handleEditCustomer = (row) => {
    setEditingCustId(row.CustomerId);
    setCustForm({
      customerCode: row.CustomerCode || '',
      customerName: row.CustomerName || '',
      contactPerson: row.ContactPerson || '',
      phone: row.Phone || '',
      location: row.Location || '',
      address: row.Address || '',
      status: row.Status || 'ACTIVE',
    });
  };

  const handleToggleCustomer = async (row) => {
    try {
      const nextActive = !row.IsActive;
      await axiosClient.patch(`/customers/${row.CustomerId}/status`, { isActive: nextActive });
      toast.success(`Customer ${nextActive ? 'activated' : 'deactivated'}.`);
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  // ── Supplier Handlers ────────────────────────────────────
  const handleSaveSupplier = async (e) => {
    e.preventDefault();
    if (!supForm.supplierName.trim()) {
      return toast.error('Supplier Name is required.');
    }
    setSavingSup(true);
    try {
      const payload = {
        supplierCode: supForm.supplierCode.trim() || null,
        supplierName: supForm.supplierName.trim(),
        contactPerson: supForm.contactPerson.trim() || null,
        phone: supForm.phone.trim() || null,
        location: supForm.location.trim() || null,
        gstNumber: supForm.gstNumber.trim() || null,
        goodsSupplied: supForm.goodsSupplied.trim() || null,
        address: supForm.address.trim() || null,
        status: supForm.status || 'ACTIVE',
      };
      if (editingSupId) {
        await axiosClient.put(`/suppliers/${editingSupId}`, payload);
        toast.success('Goods supplier updated.');
      } else {
        await axiosClient.post('/suppliers', payload);
        toast.success('Goods supplier added.');
      }
      setEditingSupId(null);
      setSupForm(EMPTY_SUPPLIER_FORM);
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingSup(false);
    }
  };

  const handleEditSupplier = (row) => {
    setEditingSupId(row.SupplierId);
    setSupForm({
      supplierCode: row.SupplierCode || '',
      supplierName: row.SupplierName || '',
      contactPerson: row.ContactPerson || '',
      phone: row.Phone || '',
      location: row.Location || '',
      gstNumber: row.GstNumber || '',
      goodsSupplied: row.GoodsSupplied || '',
      address: row.Address || '',
      status: row.Status || 'ACTIVE',
    });
  };

  const handleDeleteSupplier = async (row) => {
    if (!window.confirm(`Delete supplier "${row.SupplierName}"?`)) return;
    try {
      await axiosClient.delete(`/suppliers/${row.SupplierId}`);
      toast.success('Goods supplier deleted.');
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  // ── Goods Product Handlers ───────────────────────────────
  const handleSaveProduct = async (e) => {
    e.preventDefault();
    if (!prodForm.productName.trim()) {
      return toast.error('Product Name is required.');
    }
    if (!prodForm.category.trim()) {
      return toast.error('Category is required.');
    }
    setSavingProd(true);
    try {
      const payload = {
        productName: prodForm.productName.trim(),
        category: prodForm.category.trim(),
      };
      if (editingProdId) {
        await axiosClient.put(`/products/${editingProdId}`, payload);
        toast.success('Goods product updated.');
      } else {
        await axiosClient.post('/products', payload);
        toast.success('Goods product added.');
      }
      setEditingProdId(null);
      setProdForm((prev) => ({ productName: '', category: prev.category || (productCategories[0]?.CategoryName || '') }));
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingProd(false);
    }
  };

  const handleEditProduct = (row) => {
    setEditingProdId(row.ProductId);
    setProdForm({
      productName: row.ProductName || '',
      category: row.Category || '',
    });
  };

  const handleDeleteProduct = async (row) => {
    if (!window.confirm(`Delete product "${row.ProductName}"?`)) return;
    try {
      await axiosClient.delete(`/products/${row.ProductId}`);
      toast.success('Product deleted.');
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleAddCategory = async (e) => {
    e.preventDefault();
    const name = newCategoryName.trim();
    if (!name) return toast.error('Enter a category name.');
    setSavingCat(true);
    try {
      const res = await axiosClient.post('/product-categories', { categoryName: name });
      const created = res.data?.data;
      toast.success(`Category "${created?.CategoryName || name}" added.`);
      setNewCategoryName('');
      await loadData();
      if (created?.CategoryName) {
        setProdForm((prev) => ({ ...prev, category: created.CategoryName }));
      }
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingCat(false);
    }
  };

  const handleDeleteCategory = async (cat) => {
    if (!window.confirm(`Delete category "${cat.CategoryName}"?`)) return;
    try {
      await axiosClient.delete(`/product-categories/${cat.CategoryId}`);
      toast.success(`Category "${cat.CategoryName}" deleted.`);
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <div className="space-y-4">
      <div className="tab-bar">
        <button
          type="button"
          className={`tab-btn ${subTab === 'customers' ? 'active' : ''}`}
          onClick={() => setSubTab('customers')}
        >
          <Users size={14} style={{ display: 'inline', marginRight: 6 }} />
          Customers ({customers.length})
        </button>
        <button
          type="button"
          className={`tab-btn ${subTab === 'suppliers' ? 'active' : ''}`}
          onClick={() => setSubTab('suppliers')}
        >
          <Building2 size={14} style={{ display: 'inline', marginRight: 6 }} />
          Goods Suppliers ({suppliers.length})
        </button>
        <button
          type="button"
          className={`tab-btn ${subTab === 'products' ? 'active' : ''}`}
          onClick={() => setSubTab('products')}
        >
          <Boxes size={14} style={{ display: 'inline', marginRight: 6 }} />
          Goods Products ({products.length})
        </button>
      </div>

      {/* ── Customers ── */}
      {subTab === 'customers' && (
        <>
          <div className="card">
            <div className="card-header">
              <span className="card-title"><Users size={15} /> {editingCustId ? 'Edit Customer' : 'Add Customer'}</span>
            </div>
            <form onSubmit={handleSaveCustomer} className="card-body">
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">Customer Code *</label>
                  <input
                    type="text"
                    required
                    className="form-control"
                    placeholder="e.g. CUST-001"
                    value={custForm.customerCode}
                    onChange={(e) => setCustForm({ ...custForm, customerCode: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Customer Name *</label>
                  <input
                    type="text"
                    required
                    className="form-control"
                    placeholder="Enter customer / company name"
                    value={custForm.customerName}
                    onChange={(e) => setCustForm({ ...custForm, customerName: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Contact Person</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Contact person name"
                    value={custForm.contactPerson}
                    onChange={(e) => setCustForm({ ...custForm, contactPerson: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Phone</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Phone / mobile number"
                    value={custForm.phone}
                    onChange={(e) => setCustForm({ ...custForm, phone: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Location / City *</label>
                  <input
                    type="text"
                    required
                    className="form-control"
                    placeholder="e.g. Tuticorin"
                    value={custForm.location}
                    onChange={(e) => setCustForm({ ...custForm, location: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Status</label>
                  <select
                    className="form-control"
                    value={custForm.status}
                    onChange={(e) => setCustForm({ ...custForm, status: e.target.value })}
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="INACTIVE">INACTIVE</option>
                  </select>
                </div>
                <div className="form-group full">
                  <label className="form-label">Address</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Full billing / delivery address"
                    value={custForm.address}
                    onChange={(e) => setCustForm({ ...custForm, address: e.target.value })}
                  />
                </div>
              </div>
              <div className="flex-gap mt-3" style={{ justifyContent: 'flex-end' }}>
                {editingCustId && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => { setEditingCustId(null); setCustForm(EMPTY_CUSTOMER_FORM); }}
                  >
                    Cancel
                  </button>
                )}
                <button type="submit" className="btn btn-primary" disabled={savingCust}>
                  <Plus size={14} /> {savingCust ? 'Saving...' : editingCustId ? 'Update Customer' : 'Add Customer'}
                </button>
              </div>
            </form>
          </div>

          <div className="card">
            <div className="card-header">
              <span className="card-title">Customer List ({customers.length})</span>
            </div>
            <DataTable
              keyField="CustomerId"
              loading={loading}
              rows={customers}
              emptyMessage="No customers added yet."
              columns={[
                { key: 'CustomerCode', label: 'Code', render: (r) => <strong>{r.CustomerCode}</strong> },
                { key: 'CustomerName', label: 'Customer Name', render: (r) => <strong>{r.CustomerName}</strong> },
                { key: 'ContactPerson', label: 'Contact Person', render: (r) => r.ContactPerson || '—' },
                { key: 'Phone', label: 'Phone', render: (r) => r.Phone || '—' },
                { key: 'Location', label: 'Location' },
                { key: 'Address', label: 'Address', render: (r) => r.Address || '—' },
                { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.IsActive ? (r.Status || 'ACTIVE') : 'INACTIVE'} /> },
                {
                  key: 'actions',
                  label: 'Actions',
                  render: (r) => (
                    <div className="flex-gap">
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => handleEditCustomer(r)}>
                        <Edit3 size={13} /> Edit
                      </button>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => handleToggleCustomer(r)}>
                        {r.IsActive ? 'Deactivate' : 'Activate'}
                      </button>
                    </div>
                  ),
                },
              ]}
            />
          </div>
        </>
      )}

      {/* ── Goods Suppliers ── */}
      {subTab === 'suppliers' && (
        <>
          <div className="card">
            <div className="card-header">
              <span className="card-title"><Building2 size={15} /> {editingSupId ? 'Edit Goods Supplier' : 'Add Goods Supplier'}</span>
            </div>
            <form onSubmit={handleSaveSupplier} className="card-body">
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">Supplier Code (Optional)</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. SUP-001"
                    value={supForm.supplierCode}
                    onChange={(e) => setSupForm({ ...supForm, supplierCode: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Supplier Name *</label>
                  <input
                    type="text"
                    required
                    className="form-control"
                    placeholder="Enter supplier / vendor name"
                    value={supForm.supplierName}
                    onChange={(e) => setSupForm({ ...supForm, supplierName: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Contact Person</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Contact person name"
                    value={supForm.contactPerson}
                    onChange={(e) => setSupForm({ ...supForm, contactPerson: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Phone</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Phone / mobile number"
                    value={supForm.phone}
                    onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Location / City</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Tuticorin"
                    value={supForm.location}
                    onChange={(e) => setSupForm({ ...supForm, location: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">GST No</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="GSTIN"
                    value={supForm.gstNumber}
                    onChange={(e) => setSupForm({ ...supForm, gstNumber: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Goods Supplied</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Diesel, Bags, Pipes, Spare Parts"
                    value={supForm.goodsSupplied}
                    onChange={(e) => setSupForm({ ...supForm, goodsSupplied: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Status</label>
                  <select
                    className="form-control"
                    value={supForm.status}
                    onChange={(e) => setSupForm({ ...supForm, status: e.target.value })}
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="INACTIVE">INACTIVE</option>
                  </select>
                </div>
                <div className="form-group full">
                  <label className="form-label">Address</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Full supplier address"
                    value={supForm.address}
                    onChange={(e) => setSupForm({ ...supForm, address: e.target.value })}
                  />
                </div>
              </div>
              <div className="flex-gap mt-3" style={{ justifyContent: 'flex-end' }}>
                {editingSupId && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => { setEditingSupId(null); setSupForm(EMPTY_SUPPLIER_FORM); }}
                  >
                    Cancel
                  </button>
                )}
                <button type="submit" className="btn btn-primary" disabled={savingSup}>
                  <Plus size={14} /> {savingSup ? 'Saving...' : editingSupId ? 'Update Supplier' : 'Add Supplier'}
                </button>
              </div>
            </form>
          </div>

          <div className="card">
            <div className="card-header">
              <span className="card-title">Goods Suppliers List ({suppliers.length})</span>
            </div>
            <DataTable
              keyField="SupplierId"
              loading={loading}
              rows={suppliers}
              emptyMessage="No goods suppliers added yet."
              columns={[
                { key: 'SupplierCode', label: 'Code', render: (r) => r.SupplierCode ? <strong>{r.SupplierCode}</strong> : '—' },
                { key: 'SupplierName', label: 'Supplier Name', render: (r) => <strong>{r.SupplierName}</strong> },
                { key: 'GoodsSupplied', label: 'Goods Supplied', render: (r) => r.GoodsSupplied || '—' },
                { key: 'ContactPerson', label: 'Contact Person', render: (r) => r.ContactPerson || '—' },
                { key: 'Phone', label: 'Phone', render: (r) => r.Phone || '—' },
                { key: 'Location', label: 'Location', render: (r) => r.Location || '—' },
                { key: 'GstNumber', label: 'GST No', render: (r) => r.GstNumber || '—' },
                { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status || 'ACTIVE'} /> },
                {
                  key: 'actions',
                  label: 'Actions',
                  render: (r) => (
                    <div className="flex-gap">
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => handleEditSupplier(r)}>
                        <Edit3 size={13} /> Edit
                      </button>
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => handleDeleteSupplier(r)}>
                        <Trash2 size={13} /> Delete
                      </button>
                    </div>
                  ),
                },
              ]}
            />
          </div>
        </>
      )}

      {/* ── Goods Products ── */}
      {subTab === 'products' && (
        <>
          <div className="card">
            <div className="card-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <span className="card-title"><Boxes size={15} /> {editingProdId ? 'Edit Goods Product' : 'Add Goods Product'}</span>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setCatModalOpen(true)}
              >
                <Plus size={13} /> Add / Manage Category
              </button>
            </div>
            <form onSubmit={handleSaveProduct} className="card-body">
              <div className="form-grid" style={{ alignItems: 'flex-end' }}>
                <div className="form-group">
                  <label className="form-label">Product Name *</label>
                  <input
                    type="text"
                    required
                    className="form-control"
                    placeholder="e.g. Packing Bags, Diesel, Salt"
                    value={prodForm.productName}
                    onChange={(e) => setProdForm({ ...prodForm, productName: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Category *</label>
                  <select
                    required
                    className="form-control"
                    value={prodForm.category}
                    onChange={(e) => setProdForm({ ...prodForm, category: e.target.value })}
                  >
                    <option value="">-- Select Category --</option>
                    {productCategories.map((c) => (
                      <option key={c.CategoryId} value={c.CategoryName}>{c.CategoryName}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <div className="flex-gap">
                    <button type="submit" className="btn btn-primary" disabled={savingProd}>
                      <Plus size={14} /> {savingProd ? 'Saving...' : editingProdId ? 'Update Product' : 'Add Product'}
                    </button>
                    {editingProdId && (
                      <button
                        type="button"
                        className="btn btn-outline"
                        onClick={() => { setEditingProdId(null); setProdForm((prev) => ({ productName: '', category: prev.category || (productCategories[0]?.CategoryName || '') })); }}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </form>
          </div>

          <div className="card">
            <div className="card-header">
              <span className="card-title">Goods Products List ({products.length})</span>
            </div>
            <DataTable
              keyField="ProductId"
              loading={loading}
              rows={products}
              emptyMessage="No products added yet."
              columns={[
                { key: 'ProductName', label: 'Product Name', render: (r) => <strong>{r.ProductName}</strong> },
                { key: 'Category', label: 'Category' },
                {
                  key: 'actions',
                  label: 'Actions',
                  render: (r) => (
                    <div className="flex-gap">
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => handleEditProduct(r)}>
                        <Edit3 size={13} /> Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => handleDeleteProduct(r)}
                        title="Delete product"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ),
                },
              ]}
            />
          </div>
        </>
      )}

      <Modal
        isOpen={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        title="Add / Manage Product Categories"
        narrow
      >
        <form onSubmit={handleAddCategory} className="space-y-3">
          <div className="form-group">
            <label className="form-label">New Category Name *</label>
            <div className="flex-gap">
              <input
                type="text"
                required
                className="form-control"
                placeholder="e.g. DIESEL, PACKING, SPARES"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={savingCat}>
                <Plus size={14} /> Add
              </button>
            </div>
          </div>
        </form>
        <div className="mt-4" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {productCategories.map((cat) => (
            <div
              key={cat.CategoryId}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '8px 10px',
                borderRadius: 6,
                border: '1px solid #e2e8f0',
                background: '#f8fafc',
                fontSize: 13,
              }}
            >
              <strong>{cat.CategoryName}</strong>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => handleDeleteCategory(cat)}
                title="Delete category"
                aria-label={`Delete ${cat.CategoryName}`}
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
