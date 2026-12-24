import { useCallback, useEffect, useState } from 'react';
import { KeyRound, Plus, Save, Trash2 } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { writeCachedPanLabels } from '../utils/panLabels';

const HIDDEN_SETTING_KEYS = new Set([
  'TEMPERATURE_MAX_C',
  'ALLOW_NEGATIVE_STOCK',
  'HARVEST_CYCLE_MAX_DAYS',
  'HARVEST_CYCLE_MIN_DAYS',
  'RAKING_OPERATING_DIRECTION',
  'RAKING_TARGET_COMPLETION_PCT',
  'BITTERN_ENABLED',
  'DENSITY_MAX_BE',
  'DENSITY_MIN_BE',
  'CRYSTALLIZER_BED_THICKNESS_TARGET_CM',
]);

export default function AdminUsersSettingsPage({ embedded = false, onlySection = 'all' }) {
  const { user: currentUser } = useAuth();
  const { toast } = useToast();
  const [deletingUserId, setDeletingUserId] = useState(null);
  const [tab, setTab] = useState(onlySection === 'settings' ? 'settings' : 'users');
  const [users, setUsers] = useState([]);
  const [panDataPlots, setPanDataPlots] = useState([]);
  const [settings, setSettings] = useState([]);
  const [loading, setLoading] = useState(true);

  const [userModal, setUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [uForm, setUForm] = useState({
    username: '',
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
      if (onlySection === 'settings') {
        const sRes = await axiosClient.get('/settings');
        setSettings((sRes.data.data || []).filter((s) => !HIDDEN_SETTING_KEYS.has(s.SettingKey)));
      } else if (onlySection === 'users') {
        const [uRes, pRes] = await Promise.all([
          axiosClient.get('/users?limit=100'),
          axiosClient.get('/location-plots/pan-data'),
        ]);
        setUsers(uRes.data.data || []);
        setPanDataPlots((pRes.data.data || []).filter((pl) => pl.SaltpanId));
      } else {
        const [uRes, pRes, sRes] = await Promise.all([
          axiosClient.get('/users?limit=100'),
          axiosClient.get('/location-plots/pan-data'),
          axiosClient.get('/settings'),
        ]);
        setUsers(uRes.data.data || []);
        setPanDataPlots((pRes.data.data || []).filter((pl) => pl.SaltpanId));
        setSettings((sRes.data.data || []).filter((s) => !HIDDEN_SETTING_KEYS.has(s.SettingKey)));
      }
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [onlySection, toast]);

  useEffect(() => {
    if (onlySection === 'settings') setTab('settings');
    else if (onlySection === 'users') setTab('users');
  }, [onlySection]);

  useEffect(() => { loadData(); }, [loadData]);

  const openCreateUser = () => {
    setEditingUser(null);
    setUForm({ username: '', fullName: '', password: '', roleName: 'SUPERVISOR', isActive: true, assignedSaltpanIds: [] });
    setUserModal(true);
  };

  const openEditUser = (u) => {
    setEditingUser(u);
    const uniqueAssigned = [...new Set(
      (u.assignedSaltpans || [])
        .map((p) => Number(p.SaltpanId))
        .filter((id) => Number.isInteger(id) && id > 0)
    )];
    setUForm({
      username: u.Username,
      fullName: u.FullName,
      password: '',
      roleName: u.RoleName,
      isActive: Boolean(u.IsActive),
      assignedSaltpanIds: uniqueAssigned,
    });
    setUserModal(true);
  };

  const toggleAreaSelection = (areaPlots) => {
    const ids = areaPlots.map((pl) => pl.SaltpanId).filter(Boolean);
    const allSelected = ids.length > 0 && ids.every((id) => uForm.assignedSaltpanIds.includes(id));
    setUForm((f) => ({
      ...f,
      assignedSaltpanIds: allSelected
        ? f.assignedSaltpanIds.filter((id) => !ids.includes(id))
        : [...new Set([...f.assignedSaltpanIds, ...ids])],
    }));
  };

  const seenPlotPanIds = new Set();
  const plotsByArea = panDataPlots.reduce((acc, pl) => {
    if (!pl.SaltpanId || seenPlotPanIds.has(pl.SaltpanId)) return acc;
    seenPlotPanIds.add(pl.SaltpanId);
    const area = pl.LocationCode || 'Other';
    if (!acc[area]) acc[area] = [];
    acc[area].push(pl);
    return acc;
  }, {});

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
      const uniqueAssigned = [...new Set((uForm.assignedSaltpanIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
      if (editingUser) {
        await axiosClient.put(`/users/${editingUser.UserId}`, {
          fullName: uForm.fullName,
          roleName: uForm.roleName,
          isActive: uForm.isActive,
          assignedSaltpanIds: uniqueAssigned,
        });
        toast.success('User updated successfully');
      } else {
        await axiosClient.post('/users', { ...uForm, assignedSaltpanIds: uniqueAssigned });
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

  const handleDeleteUser = async (targetUser) => {
    if (!targetUser?.UserId || deletingUserId) return;
    if (!window.confirm(`Delete user "${targetUser.FullName}" (${targetUser.Username})?`)) return;
    setDeletingUserId(targetUser.UserId);
    try {
      await axiosClient.delete(`/users/${targetUser.UserId}`);
      toast.success(`User ${targetUser.Username} deleted`);
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setDeletingUserId(null);
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.put('/settings', {
        settings: settings.map((s) => ({ settingKey: s.SettingKey, settingValue: s.SettingValue })),
      });
      const pLbl = settings.find((s) => s.SettingKey === 'PATTHY_DISPLAY_NAME')?.SettingValue?.trim() || 'Patthy';
      const tLbl = settings.find((s) => s.SettingKey === 'THEPPAM_DISPLAY_NAME')?.SettingValue?.trim() || 'Theppam';
      writeCachedPanLabels(pLbl, tLbl);
      toast.success('System & report settings saved');
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <div>
      {embedded ? (
        <div className="flex-gap mb-3" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
              {onlySection === 'settings'
                ? 'System & Report Settings'
                : onlySection === 'users'
                  ? 'User Management (MD)'
                  : 'User Management & System Settings (MD)'}
            </h3>
            <p className="text-muted" style={{ fontSize: 12, margin: 0 }}>
              {onlySection === 'settings'
                ? 'Configure daily pan validation thresholds (Water Level Min/Max, Density, Temperature, Harvest Cycle & MD Costs)'
                : 'Authorize users, assign saltpans, reset passwords, and configure ERP operational thresholds'}
            </p>
          </div>
          {tab === 'users' && onlySection !== 'settings' && (
            <button type="button" className="btn btn-teal" onClick={openCreateUser}>
              <Plus size={15} /> Create User
            </button>
          )}
        </div>
      ) : (
        <PageHeader
          title="User Management & System Settings (MD)"
          subtitle="Authorize users, assign saltpans, reset passwords, and configure ERP operational thresholds"
          actions={tab === 'users' && (
            <button type="button" className="btn btn-teal" onClick={openCreateUser}>
              <Plus size={15} /> Create User
            </button>
          )}
        />
      )}

      {onlySection === 'all' && (
        <div className="tab-bar">
          <button type="button" className={`tab-btn ${tab === 'users' ? 'active' : ''}`} onClick={() => setTab('users')}>Authorized Users</button>
          <button type="button" className={`tab-btn ${tab === 'settings' ? 'active' : ''}`} onClick={() => setTab('settings')}>System & Report Settings</button>
        </div>
      )}

      {tab === 'users' ? (
        <div className="card">
          <DataTable
            keyField="UserId"
            loading={loading}
            rows={users}
            columns={[
              { key: 'Username', label: 'Username' },
              { key: 'FullName', label: 'Full Name' },
              { key: 'RoleName', label: 'Role', render: (r) => <StatusBadge status={r.RoleName} /> },
              {
                key: 'assignedSaltpans',
                label: 'Assigned Plots (Pan Data)',
                render: (r) => {
                  const list = r.assignedSaltpans || [];
                  if (!list.length) return r.RoleName === 'MD' ? 'All Areas (MD)' : 'Not Assigned';
                  return list
                    .map((p) => (p.LocationCode && p.PlotName ? `${p.LocationCode} — ${p.PlotName}` : (p.PanName || p.PanNumber)))
                    .join(', ');
                },
              },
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
                    {Number(currentUser?.userId) !== Number(r.UserId) && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={deletingUserId === r.UserId}
                        onClick={() => handleDeleteUser(r)}
                      >
                        <Trash2 size={13} /> {deletingUserId === r.UserId ? 'Deleting...' : 'Delete'}
                      </button>
                    )}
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
                  <label className="form-label">
                    {s.SettingKey === 'PATTHY_DISPLAY_NAME'
                      ? 'Alter Name Patthy'
                      : s.SettingKey === 'THEPPAM_DISPLAY_NAME'
                        ? 'Alter Name Theppam'
                        : s.SettingKey === 'PO_GRN_FLOW_MODE'
                          ? 'PO / GRN Workflow Mode'
                          : s.SettingKey}
                  </label>
                  {s.SettingKey === 'PO_GRN_FLOW_MODE' ? (
                    <select
                      className="form-control"
                      value={s.SettingValue || 'PO_TO_GRN'}
                      onChange={(e) => {
                        const copy = [...settings];
                        copy[idx].SettingValue = e.target.value;
                        setSettings(copy);
                      }}
                    >
                      <option value="PO_TO_GRN">PO to GRN (Create PO first, then GRN)</option>
                      <option value="GRN_TO_PO">GRN to PO (Create GRN first, then PO)</option>
                    </select>
                  ) : (
                    <input
                      className="form-control"
                      value={s.SettingValue}
                      onChange={(e) => {
                        const copy = [...settings];
                        copy[idx].SettingValue = e.target.value;
                        setSettings(copy);
                      }}
                    />
                  )}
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
            <div className="form-group">
              <label className="form-label">Role *</label>
              <select className="form-control" value={uForm.roleName} onChange={(e) => setUForm({ ...uForm, roleName: e.target.value })}>
                <option value="SUPERVISOR">SUPERVISOR</option>
                <option value="MANAGER">MANAGER</option>
                <option value="PA">PA</option>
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
              <label className="form-label">Assign Plots &amp; Pans (from Pan Data Module)</label>
              <div style={{ maxHeight: 240, overflowY: 'auto', padding: 10, border: '1px solid var(--color-border)', borderRadius: 6, display: 'flex', flexDirection: 'column', gap: 10 }}>
                {Object.keys(plotsByArea).length === 0 ? (
                  <div className="text-muted" style={{ fontSize: 12 }}>No Pan Data plots available. Add Areas &amp; Plots in Daily Pan Reports first.</div>
                ) : Object.entries(plotsByArea).map(([areaName, areaPlots]) => {
                  const allAreaSelected = areaPlots.every((pl) => uForm.assignedSaltpanIds.includes(pl.SaltpanId));
                  return (
                    <div key={areaName} style={{ borderBottom: '1px solid var(--color-border)', paddingBottom: 8 }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12.5, marginBottom: 6, color: 'var(--color-text)' }}>
                        <input
                          type="checkbox"
                          checked={allAreaSelected}
                          onChange={() => toggleAreaSelection(areaPlots)}
                        />
                        <span>Area: {areaName} ({areaPlots.length} Plots)</span>
                      </label>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 6, paddingLeft: 18 }}>
                        {areaPlots.map((pl) => (
                          <label key={pl.PlotId} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                            <input
                              type="checkbox"
                              checked={uForm.assignedSaltpanIds.includes(pl.SaltpanId)}
                              onChange={() => togglePanSelection(pl.SaltpanId)}
                            />
                            <span>{pl.PlotName} (P:{pl.PatthyCount ?? 0} / T:{pl.TheppamCount ?? 0})</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })}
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
