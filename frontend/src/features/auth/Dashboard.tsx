import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../../services/api';
import { useAuth } from '../../stores/auth';
import { useT } from '../../i18n';
import { fmt } from '../../components/ui';

interface Dash {
  sales: { invoices: number; invoiced: number; collected: number; outstanding: number; returnsCredit: number };
  inventory: { stockValueAtCost: number; lowStockLines: number };
  finance: { revenue: number; expenses: number; netIncome: number };
  counts: { employees: number; customers: number; openPurchaseOrders: number };
}

function Card({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded bg-white p-4 shadow dark:bg-slate-800"><p className="text-sm text-slate-500 dark:text-slate-400">{label}</p><p className="mt-1 text-2xl font-semibold">{value}</p></div>;
}

// Home page: the real numbers from /reports/dashboard plus a sales chart for the last 30 days.
export function Dashboard() {
  const { t } = useT();
  const me = useAuth((s) => s.me);
  const canReports = me?.permissions.includes('reports:read');
  const dash = useQuery({ queryKey: ['dash'], queryFn: () => api<Dash>('/reports/dashboard'), enabled: !!canReports });
  const byDay = useQuery({ queryKey: ['sales-by-day'], queryFn: () => api<{ day: string; total: number; invoices: number }[]>('/reports/sales-by-day'), enabled: !!canReports });

  if (!canReports) return <p>Welcome, {me?.fullName}. Ask an owner or admin for the reports permission to see the dashboard.</p>;
  if (dash.isLoading) return <p>Loading...</p>;
  if (dash.error) return <p role="alert" className="text-red-600">{(dash.error as Error).message}</p>;
  const d = dash.data!;

  return <div className="space-y-6">
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Card label="Invoiced sales" value={fmt(d.sales.invoiced)} />
      <Card label="Outstanding" value={fmt(d.sales.outstanding)} />
      <Card label="Net income" value={fmt(d.finance.netIncome)} />
      <Card label="Stock value (at cost)" value={fmt(d.inventory.stockValueAtCost)} />
      <Card label="Invoices" value={d.sales.invoices} />
      <Card label="Low stock lines" value={d.inventory.lowStockLines} />
      <Card label="Customers" value={d.counts.customers} />
      <Card label="Employees" value={d.counts.employees} />
    </div>
    <section className="rounded bg-white p-4 shadow dark:bg-slate-800">
      <h2 className="mb-2 font-semibold">{t('Sales per day (last 30 days)')}</h2>
      <div style={{ height: 240 }}><ResponsiveContainer>
        <BarChart data={byDay.data ?? []}><XAxis dataKey="day" /><YAxis /><Tooltip /><Bar dataKey="total" fill="#4f46e5" /></BarChart>
      </ResponsiveContainer></div>
    </section>
  </div>;
}
