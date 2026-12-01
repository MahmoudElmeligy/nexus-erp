import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../stores/auth';

// Sidebar navigation. Each link names the permission it needs; the backend enforces
// the same rules, this only hides links the signed-in user cannot use.
const NAV: { section: string; items: { to: string; label: string; perm: string }[] }[] = [
  { section: '', items: [{ to: '/', label: 'Dashboard', perm: '' }] },
  { section: 'Inventory', items: [
    { to: '/inventory/products', label: 'Products', perm: 'products:read' },
    { to: '/inventory/categories', label: 'Categories', perm: 'products:read' },
    { to: '/inventory/warehouses', label: 'Warehouses', perm: 'warehouses:read' },
    { to: '/inventory/stock', label: 'Stock', perm: 'stock:read' } ] },
  { section: 'Procurement', items: [
    { to: '/procurement/suppliers', label: 'Suppliers', perm: 'suppliers:read' },
    { to: '/procurement/purchase-orders', label: 'Purchase orders', perm: 'purchasing:read' },
    { to: '/procurement/receipts', label: 'Goods receipts', perm: 'purchasing:read' } ] },
  { section: 'Sales', items: [
    { to: '/sales/customers', label: 'Customers', perm: 'customers:read' },
    { to: '/sales/orders', label: 'Sales orders', perm: 'sales:read' },
    { to: '/sales/invoices', label: 'Invoices', perm: 'sales:read' } ] },
  { section: 'Finance', items: [
    { to: '/finance/accounts', label: 'Chart of accounts', perm: 'finance:read' },
    { to: '/finance/journal', label: 'Journal', perm: 'finance:read' },
    { to: '/finance/expenses', label: 'Expenses', perm: 'finance:read' },
    { to: '/finance/payments', label: 'Payments', perm: 'finance:read' },
    { to: '/finance/statements', label: 'Statements', perm: 'finance:read' } ] },
  { section: 'Manufacturing', items: [
    { to: '/manufacturing/boms', label: 'Bills of materials', perm: 'manufacturing:read' },
    { to: '/manufacturing/orders', label: 'Production orders', perm: 'manufacturing:read' } ] },
  { section: 'HR', items: [
    { to: '/hr/employees', label: 'Employees', perm: 'employees:read' },
    { to: '/hr/attendance', label: 'Attendance', perm: 'attendance:manage' },
    { to: '/hr/leaves', label: 'Leaves', perm: 'leaves:read' },
    { to: '/hr/payroll', label: 'Payroll', perm: 'payroll:read' } ] },
  { section: 'Reports', items: [{ to: '/reports', label: 'Reports & exports', perm: 'reports:read' }] },
  { section: 'Settings', items: [
    { to: '/settings/organization', label: 'Organization', perm: 'organization:read' },
    { to: '/settings/branches', label: 'Branches', perm: 'branches:read' },
    { to: '/settings/departments', label: 'Departments', perm: 'departments:read' },
    { to: '/settings/users', label: 'Users & roles', perm: 'users:read' },
    { to: '/settings/invites', label: 'Invites', perm: 'invites:manage' },
    { to: '/settings/audit', label: 'Audit log', perm: 'audit:read' } ] },
];

export function Layout() {
  const { me, logout } = useAuth();
  const perms = me?.permissions ?? [];
  return <div className="flex min-h-screen bg-slate-100 text-slate-900 dark:bg-slate-900 dark:text-white">
    <aside className="w-56 shrink-0 border-r bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
      <p className="mb-4 text-lg font-bold">{me?.organization.name}</p>
      <nav className="space-y-3 text-sm">
        {NAV.map((s, i) => {
          const items = s.items.filter((it) => !it.perm || perms.includes(it.perm));
          if (!items.length) return null;
          return <div key={i}>
            {s.section && <p className="mb-1 text-xs uppercase tracking-wide text-slate-400">{s.section}</p>}
            {items.map((it) => <NavLink key={it.to} to={it.to} end={it.to === '/'}
              className={({ isActive }) => `block rounded px-2 py-1 ${isActive ? 'bg-indigo-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-700'}`}>{it.label}</NavLink>)}
          </div>;
        })}
      </nav></aside>
    <main className="min-w-0 flex-1 p-6">
      <header className="mb-6 flex items-center justify-between text-sm">
        <span>Signed in as {me?.fullName} ({me?.email}){!me?.emailVerified && ' - email not verified yet'}</span>
        <button onClick={logout} className="rounded bg-slate-700 px-3 py-1 text-white">Log out</button></header>
      <Outlet /></main></div>;
}
