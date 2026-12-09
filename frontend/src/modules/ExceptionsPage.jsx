import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import DataTable from '../components/DataTable';
import PageHeader from '../components/PageHeader';
import StatusBadge from '../components/StatusBadge';
import { formatDateTime } from '../utils/formatters';

export default function ExceptionsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [alerts, setAlerts] = useState([]);
  const [breakdowns, setBreakdowns] = useState([]);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [savingId, setSavingId] = useState(null);
  const canAcknowledge = user?.role === 'MANAGER';

  useEffect(() => {
    let active = true;
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    Promise.all([
      axiosClient.get(`/alerts${query}`),
      axiosClient.get('/breakdowns?limit=100'),
    ]).then(([alertsResponse, breakdownsResponse]) => {
      if (!active) return;
      setAlerts(alertsResponse.data.data || []);
      setBreakdowns(breakdownsResponse.data.data || []);
    }).catch((error) => {
      if (active) toast.error(getErrorMessage(error));
    }).finally(() => {
      if (active) setLoading(false);
    });

    return () => { active = false; };
  }, [status, toast, refreshVersion]);

  const acknowledge = async (alertId) => {
    setSavingId(alertId);
    try {
      await axiosClient.post(`/alerts/${alertId}/acknowledge`);
      toast.success('Exception acknowledged');
      setLoading(true);
      setRefreshVersion((version) => version + 1);
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Operational Exceptions"
        subtitle={canAcknowledge
          ? 'Review alerts and acknowledge exceptions after follow-up.'
          : 'Read-only view of operational alerts and exceptions.'}
      />
      <div className="filter-bar">
        <div className="form-group">
          <label className="form-label" htmlFor="exception-status">Alert status</label>
          <select
            id="exception-status"
            className="form-control"
            value={status}
            onChange={(event) => { setLoading(true); setStatus(event.target.value); }}
          >
            <option value="">All statuses</option>
            <option value="SENT">Sent</option>
            <option value="PENDING">Pending</option>
            <option value="RETRY">Retrying</option>
            <option value="FAILED">Failed</option>
            <option value="ACKNOWLEDGED">Acknowledged</option>
          </select>
        </div>
      </div>
      <div className="card">
        <DataTable
          keyField="AlertId"
          loading={loading}
          rows={alerts}
          emptyMessage="No operational exceptions match this filter."
          columns={[
            { key: 'CreatedAt', label: 'Date', render: (row) => formatDateTime(row.CreatedAt) },
            { key: 'Severity', label: 'Severity', render: (row) => <StatusBadge status={row.Severity} /> },
            { key: 'Title', label: 'Exception' },
            { key: 'Message', label: 'Details' },
            {
              key: 'Location',
              label: 'Location / Pan',
              render: (row) => [row.SiteCode, row.AreaName, row.PanCode].filter(Boolean).join(' / ') || '—',
            },
            { key: 'DeliveryStatus', label: 'Status', render: (row) => <StatusBadge status={row.DeliveryStatus} /> },
            { key: 'AcknowledgedByName', label: 'Acknowledged by', render: (row) => row.AcknowledgedByName || '—' },
            {
              key: 'actions',
              label: 'Actions',
              render: (row) => canAcknowledge && row.DeliveryStatus !== 'ACKNOWLEDGED' && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={savingId === row.AlertId}
                  onClick={() => acknowledge(row.AlertId)}
                >
                  <Check size={13} /> {savingId === row.AlertId ? 'Saving...' : 'Acknowledge'}
                </button>
              ),
            },
          ]}
        />
      </div>
      <div className="card mt-4">
        <div className="card-header"><span className="card-title">Machinery Breakdowns</span></div>
        <DataTable
          keyField="BreakdownId"
          loading={loading}
          rows={breakdowns}
          emptyMessage="No machinery breakdowns recorded."
          columns={[
            { key: 'BreakdownDate', label: 'Date', render: (row) => formatDateTime(row.BreakdownDate) },
            { key: 'EquipmentCode', label: 'Equipment' },
            { key: 'PanNumber', label: 'Pan', render: (row) => row.PanNumber ? `${row.PanNumber} — ${row.PanName}` : '—' },
            { key: 'ProblemDescription', label: 'Problem' },
            { key: 'Severity', label: 'Severity', render: (row) => <StatusBadge status={row.Severity} /> },
            { key: 'Status', label: 'Status', render: (row) => <StatusBadge status={row.Status} /> },
            { key: 'ReportedByName', label: 'Reported by' },
          ]}
        />
      </div>
    </div>
  );
}
