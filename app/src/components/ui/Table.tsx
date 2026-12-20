import React from 'react';

export interface TableColumn<T> {
  key: string;
  header: string;
  align?: 'left' | 'right' | 'center';
  numeric?: boolean;
  widthClass?: string;
  render: (row: T) => React.ReactNode;
}

export interface ResponsiveTableProps<T> {
  columns: TableColumn<T>[];
  rows: T[];
  getRowKey: (row: T) => string;
  renderMobileCard: (row: T) => React.ReactNode;
  ariaLabel: string;
}

export function ResponsiveTable<T>({
  columns,
  rows,
  getRowKey,
  renderMobileCard,
  ariaLabel,
}: ResponsiveTableProps<T>) {
  return (
    <div className="w-full min-w-0">
      {/* Mobile (<768px): Priority Card Stack without horizontal page overflow */}
      <div className="flex flex-col gap-2.5 md:hidden">
        {rows.map((row) => (
          <div
            key={getRowKey(row)}
            className="p-3.5 rounded-[var(--radius-container)] min-w-0"
            style={{
              backgroundColor: 'var(--color-bg-card)',
              border: '1px solid var(--color-border-subtle)',
              boxShadow: 'var(--shadow-low)',
            }}
          >
            {renderMobileCard(row)}
          </div>
        ))}
      </div>

      {/* Tablet & Desktop (>=768px): Internal scroll wrapper + sticky header */}
      <div
        className="hidden md:block w-full overflow-x-auto rounded-[var(--radius-container)]"
        style={{
          backgroundColor: 'var(--color-bg-card)',
          border: '1px solid var(--color-border-subtle)',
          boxShadow: 'var(--shadow-low)',
        }}
      >
        <table aria-label={ariaLabel} className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr
              style={{
                backgroundColor: 'var(--color-bg-muted)',
                borderBottom: '1px solid var(--color-border-default)',
              }}
            >
              {columns.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  className={`sticky top-0 z-10 px-3.5 py-2.5 font-semibold whitespace-nowrap ${
                    col.align === 'right'
                      ? 'text-right'
                      : col.align === 'center'
                        ? 'text-center'
                        : 'text-left'
                  } ${col.widthClass ?? ''}`}
                  style={{
                    backgroundColor: 'var(--color-bg-muted)',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={getRowKey(row)}
                className="ax-table-row"
                style={{ borderBottom: '1px solid var(--color-border-subtle)' }}
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={`px-3.5 py-2.5 align-middle ${
                      col.numeric ? 'ax-tabular' : ''
                    } ${
                      col.align === 'right'
                        ? 'text-right'
                        : col.align === 'center'
                          ? 'text-center'
                          : 'text-left'
                    }`}
                    style={{ color: 'var(--color-text-primary)' }}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
