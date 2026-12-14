import { useEffect, useRef, useState } from 'react';
import { Edit3 } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import DataTable from '../components/DataTable';
import Modal from '../components/Modal';
import PageHeader from '../components/PageHeader';
import { formatPanLabel } from '../utils/panDisplay';
import { useAuth } from '../hooks/useAuth';

export default function UserPanAssignmentsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const toastRef = useRef(toast);
  const [users, setUsers] = useState([]);
  const [pans, setPans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const canAssign = ['MANAGER', 'PA'].includes(user?.role);

  useEffect(() => { toastRef.current = toast; }, [toast]);

  useEffect(() => {
    let active = true;
    Promise.all([
      axiosClient.get('/users/assignment-options'),
      axiosClient.get('/saltpans?panCategory=PLOT_MASTER&limit=200'),
    ])
      .then(([usersResponse, pansResponse]) => {
        if (!active) return;
        setUsers(usersResponse.data.data || []);
        setPans(pansResponse.data.data || []);
      })
      .catch((error) => {
        if (active) toastRef.current.error(getErrorMessage(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const openAssignments = (user) => {
    setEditingUser(user);
    const validIds = (user.assignedSaltpans || [])
      .map((pan) => pan.SaltpanId)
      .filter((id) => pans.some((p) => p.SaltpanId === id));
    setSelectedIds([...new Set(validIds)]);
  };

  const togglePan = (saltpanId) => {
    setSelectedIds((current) => current.includes(saltpanId)
      ? current.filter((id) => id !== saltpanId)
      : [...current, saltpanId]);
  };

  const saveAssignments = async (event) => {
    event.preventDefault();
    if (!editingUser) return;
    setSaving(true);
    try {
      const uniqueIds = [...new Set(selectedIds)];
      await axiosClient.put(`/users/${editingUser.UserId}/pan-assignments`, { assignedSaltpanIds: uniqueIds });
      toast.success(`Assigned pans updated for ${editingUser.FullName}`);
      setEditingUser(null);
      setUsers((current) => current.map((user) => (
        user.UserId === editingUser.UserId
          ? { ...user, assignedSaltpans: pans.filter((pan) => selectedIds.includes(pan.SaltpanId)) }
          : user
      )));
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Supervisor Pan Assignments"
        subtitle={canAssign
          ? 'Assign original Location/Plot records to Supervisors. Supervisors can enter only assigned pans.'
          : 'View Supervisor assignments. Only Managers can change pan access.'}
      />
      <div className="card">
        <DataTable
          keyField="UserId"
          loading={loading}
          rows={users}
          emptyMessage="No Supervisor accounts are available."
          columns={[
            { key: 'FullName', label: 'Supervisor' },
            { key: 'Username', label: 'Username' },
            { key: 'IsActive', label: 'Account', render: (row) => row.IsActive ? 'Active' : 'Inactive' },
            {
              key: 'assignedSaltpans',
              label: 'Assigned location plots',
              render: (row) => row.assignedSaltpans.length
                ? row.assignedSaltpans.map((pan) => formatPanLabel(pan)).join('; ')
                : 'No pans assigned',
            },
            {
              key: 'actions',
              label: 'Actions',
              render: (row) => canAssign && (
                <button type="button" className="btn btn-outline btn-sm" onClick={() => openAssignments(row)}>
                  <Edit3 size={13} /> Assign pans
                </button>
              ),
            },
          ]}
        />
      </div>

      {canAssign && <Modal
        isOpen={Boolean(editingUser)}
        onClose={() => { if (!saving) setEditingUser(null); }}
        title={editingUser ? `Assign pans — ${editingUser.FullName}` : ''}
        footer={null}
      >
        <form onSubmit={saveAssignments}>
          <div className="text-muted mb-3">Select the location/plot records this Supervisor may maintain.</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 8, maxHeight: 420, overflowY: 'auto', padding: 10, border: '1px solid var(--color-border)', borderRadius: 6 }}>
            {pans.map((pan) => (
              <label key={pan.SaltpanId} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12.5 }}>
                <input
                  type="checkbox"
                  checked={selectedIds.includes(pan.SaltpanId)}
                  onChange={() => togglePan(pan.SaltpanId)}
                />
                <span>{formatPanLabel(pan)}</span>
              </label>
            ))}
          </div>
          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" disabled={saving} onClick={() => setEditingUser(null)}>Cancel</button>
            <button type="submit" className="btn btn-teal" disabled={saving}>{saving ? 'Saving...' : 'Save assignments'}</button>
          </div>
        </form>
      </Modal>}
    </div>
  );
}
