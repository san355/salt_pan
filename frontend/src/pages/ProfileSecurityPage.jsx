import { useEffect, useState } from 'react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import { formatDateTime } from '../utils/formatters';

export default function ProfileSecurityPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState([]);

  useEffect(() => {
    axiosClient.get('/auth/login-history?limit=15')
      .then((res) => setHistory(res.data.data || []))
      .catch(() => {});
  }, []);

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    if (form.newPassword !== form.confirmPassword) {
      toast.error('New password and confirmation do not match');
      return;
    }
    setSaving(true);
    try {
      await axiosClient.post('/auth/change-password', {
        currentPassword: form.currentPassword,
        newPassword: form.newPassword,
      });
      toast.success('Password updated successfully');
      setForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader title="Profile & Account Security" subtitle="Manage your password and review login history" />

      <div className="grid-2">
        <div className="card">
          <div className="card-header"><span className="card-title">User Account Details</span></div>
          <div className="card-body">
            <p><strong>Name:</strong> {user?.fullName}</p>
            <p className="mt-2"><strong>Username:</strong> {user?.username}</p>
            <p className="mt-2"><strong>Email:</strong> {user?.email}</p>
            <p className="mt-2"><strong>Role:</strong> <StatusBadge status={user?.role} /></p>

            <hr style={{ margin: '18px 0', border: 'none', borderTop: '1px solid var(--color-border)' }} />

            <h4 className="mb-3">Change Password</h4>
            <form onSubmit={handlePasswordChange}>
              <div className="form-group mb-3">
                <label className="form-label">Current Password</label>
                <input type="password" className="form-control" required value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} />
              </div>
              <div className="form-group mb-3">
                <label className="form-label">New Password (min 8 chars)</label>
                <input type="password" className="form-control" required minLength={8} value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} />
              </div>
              <div className="form-group mb-4">
                <label className="form-label">Confirm New Password</label>
                <input type="password" className="form-control" required minLength={8} value={form.confirmPassword} onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })} />
              </div>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Updating...' : 'Update Password'}
              </button>
            </form>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><span className="card-title">Recent Login History</span></div>
          <DataTable
            keyField="LoginId"
            rows={history}
            columns={[
              { key: 'LoggedAt', label: 'Timestamp', render: (r) => formatDateTime(r.LoggedAt) },
              { key: 'Username', label: 'Username' },
              { key: 'LoginStatus', label: 'Status', render: (r) => <StatusBadge status={r.LoginStatus} /> },
              { key: 'IpAddress', label: 'IP Address', render: (r) => r.IpAddress || '-' },
            ]}
          />
        </div>
      </div>
    </div>
  );
}
