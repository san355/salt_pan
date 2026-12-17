import { ChevronLeft, ChevronRight } from 'lucide-react';

export default function DataTable({
  columns,
  rows = [],
  loading = false,
  error = null,
  emptyMessage = 'No records found.',
  pagination = null,
  onPageChange = null,
  onRowClick = null,
  keyField,
}) {
  if (loading) {
    return <div className="state-box">Loading records from SQL Server...</div>;
  }
  if (error) {
    return <div className="state-box text-danger">{error}</div>;
  }
  if (!rows.length) {
    return <div className="state-box">{emptyMessage}</div>;
  }

  return (
    <>
      <div className="table-wrap">
        <table className="erp-table">
          <thead>
            <tr>
              {columns.map((col) => {
                const alignCls = col.align === 'right' ? 'text-right' : (col.align === 'center' ? 'text-center' : '');
                return (
                  <th key={col.key} className={alignCls}>
                    {col.label}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => (
              <tr
                key={keyField ? row[keyField] : idx}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                style={onRowClick ? { cursor: 'pointer' } : undefined}
              >
                {columns.map((col) => {
                  const alignCls = col.align === 'right' ? 'text-right' : (col.align === 'center' ? 'text-center' : '');
                  return (
                    <td key={col.key} className={alignCls}>
                      {col.render ? col.render(row) : (row[col.key] ?? '-')}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pagination && onPageChange && (
        <div className="pagination-bar">
          <span>
            Showing page <strong>{pagination.page}</strong> of <strong>{pagination.totalPages}</strong> ({pagination.total} total)
          </span>
          <div className="flex-gap">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={pagination.page <= 1}
              onClick={() => onPageChange(pagination.page - 1)}
            >
              <ChevronLeft size={14} /> Prev
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => onPageChange(pagination.page + 1)}
            >
              Next <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
