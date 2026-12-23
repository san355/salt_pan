import { useEffect, useRef, useState } from 'react';
import { Edit3 } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import DataTable from '../components/DataTable';
import Modal from '../components/Modal';
import PageHeader from '../components/PageHeader';
import { useAuth } from '../hooks/useAuth';

export default function UserPanAssignmentsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const toastRef = useRef(toast);
  const [users, setUsers] = useState([]);
  const [panDataPlots, setPanDataPlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const canAssign = ['MANAGER', 'PA', 'MD'].includes(user?.role);

  useEffect(() => { toastRef.current = toast; }, [toast]);

  const loadAssignments = () => {
    setLoading(true);
    Promise.all([
      axiosClient.get('/users/assignment-options'),
      axiosClient.get('/location-plots/pan-data'),
    ])
      .then(([usersResponse, pansResponse]) => {
        setUsers(usersResponse.data.data || []);
        setPanDataPlots(pansResponse.data.data || []);
      })
      .catch((error) => {
        toastRef.current.error(getErrorMessage(error));
      })
      .finally(() => {
        setLoading(false);
      });
  };

  useEffect(() => {
    loadAssignments();
  }, []);

  const seenPlotPanIds = new Set();
  const plotsByArea = panDataPlots.reduce((acc, pl) => {
    if (!pl.SaltpanId || seenPlotPanIds.has(pl.SaltpanId)) return acc;
    seenPlotPanIds.add(pl.SaltpanId);
    const area = pl.LocationCode || 'Other';
    if (!acc[area]) acc[area] = [];
    acc[area].push(pl);
    return acc;
  }, {});

  const openAssignments = (targetUser) => {
    setEditingUser(targetUser);
    const uniqueIds = [...new Set(
      (targetUser.assignedSaltpans || [])
        .map((pan) => Number(pan.SaltpanId))
        .filter((id) => Number.isInteger(id) && id > 0)
    )];
    setSelectedIds(uniqueIds);
  };

  const togglePan = (saltpanId) => {
    setSelectedIds((current) => (current.includes(saltpanId)
      ? current.filter((id) => id !== saltpanId)
      : [...current, saltpanId]));
  };

  const toggleAreaSelection = (areaPlots) => {
    const ids = areaPlots.map((pl) => pl.SaltpanId).filter(Boolean);
    const allSelected = ids.length > 0 && ids.every((id) => selectedIds.includes(id));
    setSelectedIds((current) => (allSelected
      ? current.filter((id) => !ids.includes(id))
      : [...new Set([...current, ...ids])]));
  };

  const saveAssignments = async (event) => {
    event.preventDefault();
    if (!editingUser) return;
    setSaving(true);
    try {
      const uniqueIds = [...new Set(selectedIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
      await axiosClient.put(`/users/${editingUser.UserId}/pan-assignments`, { assignedSaltpanIds: uniqueIds });
      toast.success(`Assigned pans updated for ${editingUser.FullName}`);
      setEditingUser(null);
      loadAssignments();
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Pan Assignments (Managers & Supervisors)"
        subtitle={canAssign
          ? 'View and assign Area & Plot records (from Pan Data) for Managers and Supervisors.'
          : 'View Manager and Supervisor pan assignments.'}
      />
      <div className="card">
        <DataTable
          keyField="UserId"
          loading={loading}
          rows={users}
          emptyMessage="No Manager or Supervisor accounts are available."
          columns={[
            { key: 'FullName', label: 'Name' },
            {
              key: 'RoleName',
              label: 'Role',
              render: (row) => (
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: row.RoleName === 'MANAGER' ? '#dbeafe' : '#f1f5f9',
                    color: row.RoleName === 'MANAGER' ? '#1d4ed8' : '#334155',
                  }}
                >
                  {row.RoleName || 'SUPERVISOR'}
                </span>
              ),
            },
            { key: 'Username', label: 'Username' },
            { key: 'Email', label: 'Email', render: (row) => row.Email || '-' },
            { key: 'IsActive', label: 'Account', render: (row) => (row.IsActive ? 'Active' : 'Inactive') },
            {
              key: 'assignedSaltpans',
              label: 'Assigned Plots (Pan Data)',
              render: (row) => {
                const list = row.assignedSaltpans || [];
                if (!list.length) return 'No pans assigned';
                return list
                  .map((p) => (p.LocationCode && p.PlotName ? `${p.LocationCode} — ${p.PlotName}` : (p.PanName || p.PanNumber)))
                  .join(', ');
              },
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

      {canAssign && (
        <Modal
          isOpen={Boolean(editingUser)}
          onClose={() => { if (!saving) setEditingUser(null); }}
          title={editingUser ? `Assign Plots & Pans — ${editingUser.FullName}` : ''}
          footer={null}
        >
          <form onSubmit={saveAssignments}>
            <div className="text-muted mb-3">Select Area or individual Plots this Supervisor may maintain.</div>
            <div style={{ maxHeight: 360, overflowY: 'auto', padding: 10, border: '1px solid var(--color-border)', borderRadius: 6, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {Object.keys(plotsByArea).length === 0 ? (
                <div className="text-muted" style={{ fontSize: 12 }}>No Pan Data plots available. Add Areas &amp; Plots in Daily Pan Reports first.</div>
              ) : Object.entries(plotsByArea).map(([areaName, areaPlots]) => {
                const allAreaSelected = areaPlots.every((pl) => selectedIds.includes(pl.SaltpanId));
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
                            checked={selectedIds.includes(pl.SaltpanId)}
                            onChange={() => togglePan(pl.SaltpanId)}
                          />
                          <span>{pl.PlotName} (P:{pl.PatthyCount || 0} / T:{pl.TheppamCount || 0})</span>
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" disabled={saving} onClick={() => setEditingUser(null)}>Cancel</button>
              <button type="submit" className="btn btn-teal" disabled={saving}>{saving ? 'Saving...' : 'Save assignments'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
