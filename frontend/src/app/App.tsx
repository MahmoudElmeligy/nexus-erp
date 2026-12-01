import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '../stores/auth';
import { LoginPage, RegisterPage } from '../features/auth/AuthPages';
import { Dashboard } from '../features/auth/Dashboard';
import { Layout } from '../components/Layout';
import { CategoriesPage, ProductsPage, StockPage, WarehousesPage } from '../features/inventory/InventoryPages';
import { PurchaseOrdersPage, ReceiptsPage, SuppliersPage } from '../features/procurement/ProcurementPages';
import { CustomersPage, InvoicesPage, SalesOrdersPage } from '../features/sales/SalesPages';
import { AccountsPage, ExpensesPage, JournalPage, PaymentsPage, StatementsPage } from '../features/finance/FinancePages';
import { BomsPage, ProductionOrdersPage } from '../features/manufacturing/ManufacturingPages';
import { AttendancePage, EmployeesPage, LeavesPage, PayrollPage } from '../features/hr/HrPages';
import { ReportsPage } from '../features/reports/ReportsPage';
import { AuditPage, BranchesPage, DepartmentsPage, InvitesPage, OrganizationPage, UsersRolesPage } from '../features/settings/SettingsPages';

export function App() {
  const { me, ready, init } = useAuth();
  useEffect(() => { init(); }, [init]);
  if (!ready) return <p className="p-8">Loading...</p>;
  return <Routes>
    <Route path="/login" element={me ? <Navigate to="/" /> : <LoginPage />} />
    <Route path="/register" element={me ? <Navigate to="/" /> : <RegisterPage />} />
    {/* Every signed-in page lives inside the sidebar layout. */}
    <Route element={me ? <Layout /> : <Navigate to="/login" />}>
      <Route path="/" element={<Dashboard />} />
      <Route path="/inventory/products" element={<ProductsPage />} />
      <Route path="/inventory/categories" element={<CategoriesPage />} />
      <Route path="/inventory/warehouses" element={<WarehousesPage />} />
      <Route path="/inventory/stock" element={<StockPage />} />
      <Route path="/procurement/suppliers" element={<SuppliersPage />} />
      <Route path="/procurement/purchase-orders" element={<PurchaseOrdersPage />} />
      <Route path="/procurement/receipts" element={<ReceiptsPage />} />
      <Route path="/sales/customers" element={<CustomersPage />} />
      <Route path="/sales/orders" element={<SalesOrdersPage />} />
      <Route path="/sales/invoices" element={<InvoicesPage />} />
      <Route path="/finance/accounts" element={<AccountsPage />} />
      <Route path="/finance/journal" element={<JournalPage />} />
      <Route path="/finance/expenses" element={<ExpensesPage />} />
      <Route path="/finance/payments" element={<PaymentsPage />} />
      <Route path="/finance/statements" element={<StatementsPage />} />
      <Route path="/manufacturing/boms" element={<BomsPage />} />
      <Route path="/manufacturing/orders" element={<ProductionOrdersPage />} />
      <Route path="/hr/employees" element={<EmployeesPage />} />
      <Route path="/hr/attendance" element={<AttendancePage />} />
      <Route path="/hr/leaves" element={<LeavesPage />} />
      <Route path="/hr/payroll" element={<PayrollPage />} />
      <Route path="/reports" element={<ReportsPage />} />
      <Route path="/settings/organization" element={<OrganizationPage />} />
      <Route path="/settings/branches" element={<BranchesPage />} />
      <Route path="/settings/departments" element={<DepartmentsPage />} />
      <Route path="/settings/users" element={<UsersRolesPage />} />
      <Route path="/settings/invites" element={<InvitesPage />} />
      <Route path="/settings/audit" element={<AuditPage />} />
      <Route path="*" element={<Navigate to="/" />} />
    </Route>
  </Routes>;
}
