// Shapes returned by the Nexus API. Decimals arrive as numbers (the API converts them).

export interface Paged<T> { items: T[]; total: number; page: number; pageSize: number }

export interface Category { id: string; name: string }
export interface Product { id: string; sku: string; name: string; categoryId: string | null; unit: string | null; costPrice: number; salePrice: number; reorderLevel: number }
export interface Warehouse { id: string; name: string; branchId: string | null }
export interface StockRow { productId: string; warehouseId: string; sku: string; product: string; warehouse: string; quantity: number; lowStock: boolean }
export interface Movement { id: string; type: string; quantity: number; reason: string | null; createdAt: string; productId: string; warehouseId: string }

export interface Supplier { id: string; name: string; email: string | null; phone: string | null }
export interface Customer { id: string; name: string; email: string | null; phone: string | null }

export interface PoItem { id: string; productId: string; quantity: number; receivedQuantity: number; unitCost: number }
export interface PurchaseOrder { id: string; number: number; status: string; supplierId: string; notes: string | null; total: number; paidAmount: number; createdAt: string; items?: PoItem[] }
export interface Receipt { id: string; purchaseOrderId: string; warehouseId: string; createdAt: string; items: { id: string; productId: string; quantity: number }[] }

export interface SoItem { id: string; productId: string; quantity: number; returnedQuantity: number; unitPrice: number }
export interface Invoice { id: string; number: number; status: string; total: number; paidAmount: number; issuedAt: string; salesOrderId: string }
export interface SalesOrder { id: string; number: number; status: string; customerId: string; warehouseId: string | null; total: number; createdAt: string; items?: SoItem[]; invoice?: Invoice | null }

export interface Account { id: string; code: string; name: string; type: string }
export interface JournalLine { id: string; accountId: string; debit: number; credit: number }
export interface JournalEntry { id: string; number: number; date: string; memo: string; refType: string | null; reversesId: string | null; lines: JournalLine[] }
export interface Expense { id: string; accountId: string; amount: number; description: string; date: string }
export interface Payment { id: string; direction: string; amount: number; method: string; invoiceId: string | null; purchaseOrderId: string | null; createdAt: string }
export interface TrialBalance { accounts: { id: string; code: string; name: string; type: string; debit: number; credit: number; balance: number }[]; totalDebit: number; totalCredit: number; balanced: boolean }
export interface IncomeStatement { revenue: { code: string; name: string; balance: number }[]; expenses: { code: string; name: string; balance: number }[]; totalRevenue: number; totalExpenses: number; netIncome: number }

export interface Bom { id: string; productId: string; name: string; outputQuantity: number; components: { id: string; productId: string; quantity: number }[] }
export interface ProductionOrder { id: string; number: number; status: string; bomId: string; warehouseId: string; batches: number; createdAt: string; materials: { id: string; productId: string; quantity: number }[]; outputs: { id: string; productId: string; quantity: number }[] }

export interface Employee { id: string; fullName: string; email: string | null; jobTitle: string | null; salary: number | null; hiredAt: string | null; branchId: string | null; departmentId: string | null }
export interface Attendance { id: string; employeeId: string; day: string; checkIn: string; checkOut: string | null }
export interface Leave { id: string; employeeId: string; type: string; startDate: string; endDate: string; days: number; status: string }
export interface Payroll { id: string; employeeId: string; period: string; baseSalary: number; deductions: number; net: number; status: string; paidAt: string | null }

export interface Branch { id: string; name: string; city: string | null; address: string | null }
export interface Department { id: string; name: string; branchId: string | null }
export interface Role { id: string; name: string; isSystem: boolean; permissions: string[] }
export interface UserRow { id: string; email: string; fullName: string }
export interface Invite { id: string; email: string; roleId: string; expiresAt: string; createdAt: string }
export interface AuditLog { id: string; action: string; entity: string | null; entityId: string | null; createdAt: string; userId: string | null }
export interface OrgInfo { id: string; name: string; slug: string; plan: string; limits: { members: number | string; branches: number | string }; usage: { members: number; branches: number } }
