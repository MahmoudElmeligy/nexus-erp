import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, downloadFile } from '../../services/api';
import { Btn, DataTable, ErrText, PageHead, fmt } from '../../components/ui';
import { useT } from '../../i18n';

// Reports hub: charts, low stock, top products, and CSV exports.
export function ReportsPage() {
  const { t } = useT();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [exportError, setExportError] = useState('');
  const range = `${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}`;
  const byDay = useQuery({ queryKey: ['sales-by-day', from, to], queryFn: () => api<{ day: string; total: number; invoices: number }[]>(`/reports/sales-by-day?x=1${range}`) });
  const lowStock = useQuery({ queryKey: ['low-stock'], queryFn: () => api<{ sku: string; name: string; warehouse: string; quantity: number; reorderLevel: number }[]>('/reports/low-stock') });
  const top = useQuery({ queryKey: ['top-products'], queryFn: () => api<{ sku: string; name: string; units: number; revenue: number }[]>('/reports/top-products') });
  async function doExport(kind: string) {
    setExportError('');
    try { await downloadFile(`/reports/export/${kind}`, `${kind}.csv`); } catch (e) { setExportError((e as Error).message); }
  }
  return <div className="space-y-8">
    <section>
      <PageHead title="Sales per day" />
      <div className="mb-3 flex gap-2 text-sm">
        <input className="rounded border border-slate-300 px-3 py-1.5 dark:border-slate-600 dark:bg-slate-800" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input className="rounded border border-slate-300 px-3 py-1.5 dark:border-slate-600 dark:bg-slate-800" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      <div className="rounded bg-white p-4 shadow dark:bg-slate-800" style={{ height: 260 }}><ResponsiveContainer>
        <BarChart data={byDay.data ?? []}><XAxis dataKey="day" /><YAxis /><Tooltip /><Bar dataKey="total" fill="#4f46e5" /></BarChart>
      </ResponsiveContainer></div>
    </section>
    <section>
      <PageHead title="Low stock" />
      <DataTable rows={lowStock.data} empty="No products below their reorder level" cols={[
        { head: 'SKU', cell: (r) => r.sku },
        { head: 'Product', cell: (r) => r.name },
        { head: 'Warehouse', cell: (r) => r.warehouse },
        { head: 'On hand', cell: (r) => fmt(r.quantity) },
        { head: 'Reorder at', cell: (r) => fmt(r.reorderLevel) },
      ]} />
    </section>
    <section>
      <PageHead title="Top products (by units sold)" />
      <DataTable rows={top.data} empty="No confirmed sales yet" cols={[
        { head: 'SKU', cell: (r) => r.sku },
        { head: 'Product', cell: (r) => r.name },
        { head: 'Units', cell: (r) => fmt(r.units) },
        { head: 'Revenue', cell: (r) => fmt(r.revenue) },
      ]} />
    </section>
    <section>
      <PageHead title="CSV exports" />
      <p className="mb-3 text-sm text-slate-500">Each export downloads the current data as a CSV file (opens in Excel).</p>
      <div className="flex gap-2">
        <Btn variant="ghost" onClick={() => doExport('invoices')}>Invoices</Btn>
        <Btn variant="ghost" onClick={() => doExport('stock')}>Stock</Btn>
        <Btn variant="ghost" onClick={() => doExport('payroll')}>Payroll</Btn></div>
      <ErrText error={exportError} />
    </section>
  </div>;
}
