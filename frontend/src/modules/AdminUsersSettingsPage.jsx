import { useCallback, useEffect, useState } from 'react';
import { KeyRound, Plus, Save } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatPanLabel } from '../utils/panDisplay';

export default function AdminUsersSettingsPage() {
  const { toast } = useToast();
  const [tab, setTab] = useState('users');
  const [users, setUsers] = useState([]);
  const [saltpans, setSaltpans] = useState([]);
  const [settings, setSettings] = useState([]);
  const [loading, setLoading] = useState(true);

  const [userModal, setUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [uForm, setUForm] = useState({
    username: '',
    email: '',
    fullName: '',
    password: '',
    roleName: 'SUPERVISOR',
    isActive: true,
    assignedSaltpanIds: [],
  });

  const [pwdTarget, setPwdTarget] = useState(null);
  const [newPassword, setNewPassword] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, pRes, sRes] = await Promise.all([
        axiosClient.get('/users?limit=100'),
        axiosClient.get('/saltpans?limit=100'),
        axiosClient.get('/settings'),
      ]);
      setUsers(uRes.data.data || []);
      setSaltpans(pRes.data.data || []);
      setSettings(sRes.data.data || []);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const openCreateUser = () => {
    setEditingUser(null);
    setUForm({ username: '', email: '', fullName: '', password: '', roleName: 'SUPERVISOR', isActive: true, assignedSaltpanIds: [] });
    setUserModal(true);
  };

  const openEditUser = (u) => {
    setEditingUser(u);
    setUForm({
      username: u.Username,
      email: u.Email,
      fullName: u.FullName,
      password: '',
      roleName: u.RoleName,
      isActive: Boolean(u.IsActive),
      assignedSaltpanIds: (u.assignedSaltpans || []).map((p) => p.SaltpanId),
    });
    setUserModal(true);
  };

  const togglePanSelection = (panId) => {
    setUForm((f) => ({
      ...f,
      assignedSaltpanIds: f.assignedSaltpanIds.includes(panId)
        ? f.assignedSaltpanIds.filter((id) => id !== panId)
        : [...f.assignedSaltpanIds, panId],
    }));
  };

  const handleSaveUser = async (e) => {
    e.preventDefault();
    try {
      if (editingUser) {
        await axiosClient.put(`/users/${editingUser.UserId}`, {
          fullName: uForm.fullName,
          email: uForm.email,
          roleName: uForm.roleName,
          isActive: uForm.isActive,
          assignedSaltpanIds: uForm.assignedSaltpanIds,
        });
        toast.success('User updated successfully');
      } else {
        await axiosClient.post('/users', uForm);
        toast.success('User account created');
      }
      setUserModal(false);
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleResetPwd = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post(`/users/${pwdTarget.UserId}/reset-password`, {
        newPassword,
        mustChangePassword: true,
      });
      toast.success(`Password reset for ${pwdTarget.Username}`);
      setPwdTarget(null);
      setNewPassword('');
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.put('/settings', {
        settings: settings.map((s) => ({ settingKey: s.SettingKey, settingValue: s.SettingValue })),
      });
      toast.success('System & report settings saved');
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <div>
      <PageHeader
        title="User Management & System Settings (MD)"
        subtitle="Authorize users, assign saltpans, reset passwords, and configure ERP operational thresholds"
        actions={tab === 'users' && (
          <button type="button" className="btn btn-teal" onClick={openCreateUser}>
            <Plus size={15} /> Create User
          </button>
        )}
      />

      <div className="tab-bar">
        <button type="button" className={`tab-btn ${tab === 'users' ? 'active' : ''}`} onClick={() => setTab('users')}>Authorized Users</button>
        <button type="button" className={`tab-btn ${tab === 'settings' ? 'active' : ''}`} onClick={() => setTab('settings')}>System & Report Settings</button>
      </div>

      {tab === 'users' ? (
        <div className="card">
          <DataTable
            keyField="UserId"
            loading={loading}
            rows={users}
            columns={[
              { key: 'Username', label: 'Username' },
              { key: 'FullName', label: 'Full Name' },
              { key: 'Email', label: 'Email' },
              { key: 'RoleName', label: 'Role', render: (r) => <StatusBadge status={r.RoleName} /> },
              { key: 'assignedSaltpans', label: 'Assigned Saltpans', render: (r) => r.assignedSaltpans?.map((p) => p.PanNumber).join(', ') || 'All / None' },
              { key: 'IsActive', label: 'Status', render: (r) => <StatusBadge status={r.IsActive ? 'ACTIVE' : 'INACTIVE'} /> },
              {
                key: 'actions',
                label: 'Actions',
                render: (r) => (
                  <div className="flex-gap">
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => openEditUser(r)}>Edit / Assign</button>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setPwdTarget(r)}>
                      <KeyRound size={13} /> Reset Pwd
                    </button>
                  </div>
                ),
              },
            ]}
          />
        </div>
      ) : (
        <div className="card">
          <form onSubmit={handleSaveSettings} className="card-body">
            <div className="form-grid">
              {settings.map((s, idx) => (
                <div className="form-group" key={s.SettingKey}>
                  <label className="form-label">{s.SettingKey} ({s.SettingGroup})</label>
                  <input
                    className="form-control"
                    value={s.SettingValue}
                    onChange={(e) => {
                      const copy = [...settings];
                      copy[idx].SettingValue = e.target.value;
                      setSettings(copy);
                    }}
                  />
                  <span className="text-muted" style={{ fontSize: 11.5 }}>{s.Description}</span>
                </div>
              ))}
            </div>
            <div className="mt-4">
              <button type="submit" className="btn btn-teal">
                <Save size={15} /> Save All Settings
              </button>
            </div>
          </form>
        </div>
      )}

      <Modal isOpen={userModal} onClose={() => setUserModal(false)} title={editingUser ? `Edit User: ${editingUser.Username}` : 'Create New User'}>
        <form onSubmit={handleSaveUser}>
          <div className="form-grid">
            {!editingUser && (
              <>
                <div className="form-group"><label className="form-label">Username *</label><input className="form-control" required value={uForm.username} onChange={(e) => setUForm({ ...uForm, username: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Initial Password *</label><input type="password" minLength={8} className="form-control" required value={uForm.password} onChange={(e) => setUForm({ ...uForm, password: e.target.value })} /></div>
              </>
            )}
            <div className="form-group"><label className="form-label">Full Name *</label><input className="form-control" required value={uForm.fullName} onChange={(e) => setUForm({ ...uForm, fullName: e.target.value })} /></div>
            <div className="form-group"><label className="form-label">Email *</label><input type="email" className="form-control" required value={uForm.email} onChange={(e) => setUForm({ ...uForm, email: e.target.value })} /></div>
            <div className="form-group">
              <label className="form-label">Role *</label>
              <select className="form-control" value={uForm.roleName} onChange={(e) => setUForm({ ...uForm, roleName: e.target.value })}>
                <option value="SUPERVISOR">SUPERVISOR</option>
                <option value="MANAGER">MANAGER</option>
                <option value="MD">MD</option>
              </select>
            </div>
            {editingUser && (
              <div className="form-group" style={{ justifyContent: 'center' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 18 }}>
                  <input type="checkbox" checked={uForm.isActive} onChange={(e) => setUForm({ ...uForm, isActive: e.target.checked })} />
                  <span>Account Active</span>
                </label>
              </div>
            )}
            <div className="form-group full">
              <label className="form-label">Assigned Saltpans</label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 8, maxHeight: 160, overflowY: 'auto', padding: 10, border: '1px solid var(--color-border)', borderRadius: 6 }}>
                {saltpans.map((p) => (
                  <label key={p.SaltpanId} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                    <input type="checkbox" checked={uForm.assignedSaltpanIds.includes(p.SaltpanId)} onChange={() => togglePanSelection(p.SaltpanId)} />
                    <span>{formatPanLabel(p)}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setUserModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-teal">Save User</button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={Boolean(pwdTarget)} onClose={() => setPwdTarget(null)} title={`Reset Password — ${pwdTarget?.Username}`} narrow>
        <form onSubmit={handleResetPwd}>
          <div className="form-group mb-4">
            <label className="form-label">New Password (min 8 characters) *</label>
            <input type="password" minLength={8} className="form-control" required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          </div>
          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setPwdTarget(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Reset Password</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
