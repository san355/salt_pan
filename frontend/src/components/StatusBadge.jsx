const STATUS_MAP = {
  ACTIVE: { cls: 'badge-success', label: 'Active' },
  WORKING: { cls: 'badge-success', label: 'Working' },
  APPROVED: { cls: 'badge-success', label: 'Approved' },
  COMPLETED: { cls: 'badge-success', label: 'Completed' },
  RESOLVED: { cls: 'badge-success', label: 'Resolved' },
  DELIVERED: { cls: 'badge-success', label: 'Delivered' },
  PRESENT: { cls: 'badge-success', label: 'Present' },
  SUCCESS: { cls: 'badge-success', label: 'Success' },

  SUBMITTED: { cls: 'badge-info', label: 'Submitted' },
  UNDER_REVIEW: { cls: 'badge-info', label: 'Under Review' },
  IN_PROGRESS: { cls: 'badge-info', label: 'In Progress' },
  IN_TRANSIT: { cls: 'badge-info', label: 'In Transit' },
  DISPATCHED: { cls: 'badge-info', label: 'Dispatched' },

  DRAFT: { cls: 'badge-neutral', label: 'Draft' },
  INACTIVE: { cls: 'badge-neutral', label: 'Inactive' },
  PENDING: { cls: 'badge-warning', label: 'Pending' },
  HALF_DAY: { cls: 'badge-warning', label: 'Half Day' },
  MAINTENANCE: { cls: 'badge-warning', label: 'Maintenance' },
  UNDER_MAINTENANCE: { cls: 'badge-warning', label: 'Under Maint.' },
  CORRECTION_REQUESTED: { cls: 'badge-warning', label: 'Correction Req.' },
  OPEN: { cls: 'badge-warning', label: 'Open' },

  REJECTED: { cls: 'badge-danger', label: 'Rejected' },
  BREAKDOWN: { cls: 'badge-danger', label: 'Breakdown' },
  CRITICAL: { cls: 'badge-danger', label: 'Critical' },
  HIGH: { cls: 'badge-danger', label: 'High' },
  ABSENT: { cls: 'badge-danger', label: 'Absent' },
  CANCELLED: { cls: 'badge-danger', label: 'Cancelled' },
  FAILED: { cls: 'badge-danger', label: 'Failed' },
};

export default function StatusBadge({ status }) {
  const key = String(status || '').toUpperCase();
  const cfg = STATUS_MAP[key] || { cls: 'badge-neutral', label: status || '-' };
  return <span className={`status-badge ${cfg.cls}`}>{cfg.label}</span>;
}
