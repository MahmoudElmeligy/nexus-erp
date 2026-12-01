import { ReactNode, createContext, useContext, useEffect, useState } from 'react';

// Language and dark-mode preferences.
// t() uses the English string as its key: anything missing from the Arabic
// dictionary falls back to English instead of breaking the page.

export type Lang = 'en' | 'ar';

// Arabic translations for the shared chrome (navigation, common buttons,
// shared components). Module-specific strings live under their section below.
const AR: Record<string, string> = {
  // ---- navigation & layout ----
  Dashboard: 'لوحة التحكم',
  Inventory: 'المخزون',
  Products: 'المنتجات',
  Categories: 'التصنيفات',
  Warehouses: 'المخازن',
  Stock: 'الأرصدة',
  Procurement: 'المشتريات',
  Suppliers: 'الموردون',
  'Purchase orders': 'أوامر الشراء',
  'Goods receipts': 'إذونات الاستلام',
  Sales: 'المبيعات',
  Customers: 'العملاء',
  'Sales orders': 'أوامر البيع',
  Invoices: 'الفواتير',
  Finance: 'الحسابات',
  'Chart of accounts': 'شجرة الحسابات',
  Journal: 'قيود اليومية',
  Expenses: 'المصروفات',
  Payments: 'المدفوعات',
  Statements: 'كشوف الحساب',
  Manufacturing: 'التصنيع',
  'Bills of materials': 'قوائم المكونات',
  'Production orders': 'أوامر الإنتاج',
  HR: 'الموارد البشرية',
  Employees: 'الموظفون',
  Attendance: 'الحضور',
  Leaves: 'الإجازات',
  Payroll: 'المرتبات',
  Reports: 'التقارير',
  'Reports & exports': 'التقارير والتصدير',
  Settings: 'الإعدادات',
  Organization: 'الشركة',
  Branches: 'الفروع',
  Departments: 'الأقسام',
  'Users & roles': 'المستخدمون والأدوار',
  Invites: 'الدعوات',
  'Audit log': 'سجل المراجعة',
  'Log out': 'تسجيل الخروج',
  'Signed in as': 'مسجَّل الدخول باسم',
  ' - email not verified yet': ' - البريد غير مؤكد بعد',

  // ---- shared components ----
  Close: 'إغلاق',
  'Loading...': 'جارٍ التحميل...',
  'Nothing here yet': 'لا يوجد شيء هنا بعد',
  Previous: 'السابق',
  Next: 'التالي',
  Page: 'صفحة',
  of: 'من',

  // ---- auth pages ----
  'Sign in': 'تسجيل الدخول',
  'Create your company': 'أنشئ شركتك',
  'Full name': 'الاسم الكامل',
  Email: 'البريد الإلكتروني',
  Password: 'كلمة المرور',
  'Company name': 'اسم الشركة',
  'Need an account? Register your company': 'ليس لديك حساب؟ سجّل شركتك',
  'Have an account? Sign in': 'لديك حساب؟ سجّل الدخول',
  'Forgot password?': 'نسيت كلمة المرور؟',
  'Reset password': 'إعادة تعيين كلمة المرور',
  'Send reset link': 'إرسال رابط إعادة التعيين',
  'Accept invite': 'قبول الدعوة',
  'Verify email': 'تأكيد البريد',

  // ---- common actions & labels ----
  Save: 'حفظ',
  Cancel: 'إلغاء',
  Delete: 'حذف',
  Edit: 'تعديل',
  Add: 'إضافة',
  Search: 'بحث',
  Name: 'الاسم',
  Phone: 'الهاتف',
  Status: 'الحالة',
  Total: 'الإجمالي',
  Date: 'التاريخ',
  Actions: 'إجراءات',
  'Export CSV': 'تصدير CSV',
  'All statuses': 'كل الحالات',
  'New product': 'منتج جديد',
  'New category': 'تصنيف جديد',
  'New warehouse': 'مخزن جديد',
  'New supplier': 'مورد جديد',
  'New customer': 'عميل جديد',
  'New employee': 'موظف جديد',
  'New purchase order': 'أمر شراء جديد',
  'New sales order': 'أمر بيع جديد',
  'New expense': 'مصروف جديد',
  'New payment': 'دفعة جديدة',
  'New branch': 'فرع جديد',
  'New department': 'قسم جديد',
  'New role': 'دور جديد',
  'Invite user': 'دعوة مستخدم',
  'Save changes': 'حفظ التغييرات',
  'Create employee': 'إنشاء الموظف',
  'Edit employee': 'تعديل الموظف',
  'Search by name or SKU': 'ابحث بالاسم أو الكود',
  'Search by name or email': 'ابحث بالاسم أو البريد',
  'Search by name, email or phone': 'ابحث بالاسم أو البريد أو الهاتف',

  // ---- module pages: titles, table heads, field labels, buttons ----
  Account: 'الحساب',
  Action: 'الإجراء',
  Address: 'العنوان',
  Amount: 'المبلغ',
  BOM: 'قائمة المكونات',
  'Back into warehouse': 'إرجاع إلى المخزن',
  Balance: 'الرصيد',
  Base: 'الأساسي',
  Batches: 'التشغيلات',
  'Bill of materials': 'قائمة مكونات',
  Branch: 'الفرع',
  'By user': 'حسب المستخدم',
  'CSV exports': 'تصدير CSV',
  Category: 'التصنيف',
  'Change plan (no billing yet, the switch is immediate)': 'تغيير الخطة (لا فوترة بعد، التبديل فوري)',
  'Check in': 'تسجيل حضور',
  'Check out': 'تسجيل انصراف',
  City: 'المدينة',
  Code: 'الكود',
  'Code (digits)': 'الكود (أرقام)',
  Component: 'المكوّن',
  Components: 'المكوّنات',
  Cost: 'التكلفة',
  'Cost price': 'سعر التكلفة',
  Created: 'تاريخ الإنشاء',
  Credit: 'دائن',
  Customer: 'العميل',
  'Date (optional)': 'التاريخ (اختياري)',
  Day: 'اليوم',
  Days: 'الأيام',
  Debit: 'مدين',
  Deductions: 'الخصومات',
  Department: 'القسم',
  Description: 'الوصف',
  Direction: 'الاتجاه',
  Employee: 'الموظف',
  'End date': 'تاريخ النهاية',
  Entity: 'الكيان',
  Expires: 'تنتهي في',
  From: 'من',
  Hired: 'التعيين',
  'Hired at': 'تاريخ التعيين',
  'Income statement': 'قائمة الدخل',
  'Invoice (optional)': 'الفاتورة (اختياري)',
  Issued: 'تاريخ الإصدار',
  Items: 'الأصناف',
  'Job title': 'المسمى الوظيفي',
  Kind: 'النوع',
  'Linked to': 'مرتبط بـ',
  'Low stock': 'مخزون منخفض',
  Memo: 'البيان',
  Method: 'طريقة الدفع',
  'Monthly salary': 'المرتب الشهري',
  Net: 'الصافي',
  'New bill of materials': 'قائمة مكونات جديدة',
  'New category name': 'اسم التصنيف الجديد',
  'New journal entry': 'قيد يومية جديد',
  'New warehouse name': 'اسم المخزن الجديد',
  'Notes (optional)': 'ملاحظات (اختياري)',
  'On hand': 'المتاح',
  Ordered: 'المطلوب',
  'Output per batch': 'الناتج لكل تشغيلة',
  Paid: 'المدفوع',
  'Password (8+, upper, lower, digit)': 'كلمة المرور (8+ أحرف، كبير وصغير ورقم)',
  Period: 'الفترة',
  'Period (month)': 'الفترة (الشهر)',
  Permissions: 'الصلاحيات',
  Produces: 'ينتج',
  'Produces product': 'المنتج الناتج',
  Product: 'المنتج',
  'Purchase order': 'أمر الشراء',
  'Purchase order (optional)': 'أمر الشراء (اختياري)',
  Qty: 'الكمية',
  Quantity: 'الكمية',
  Reason: 'السبب',
  'Reason (optional)': 'السبب (اختياري)',
  'Receive now': 'استلام الآن',
  Received: 'المستلَم',
  'Reorder at': 'حد إعادة الطلب',
  'Reorder level': 'مستوى إعادة الطلب',
  'Request leave': 'طلب إجازة',
  'Return qty': 'كمية المرتجع',
  Returnable: 'القابل للإرجاع',
  Returned: 'المرتجع',
  Revenue: 'الإيراد',
  Role: 'الدور',
  'Role name': 'اسم الدور',
  Roles: 'الأدوار',
  SKU: 'الكود',
  Salary: 'المرتب',
  Sale: 'البيع',
  'Sale price': 'سعر البيع',
  'Sales order': 'أمر البيع',
  'Sales per day': 'المبيعات اليومية',
  'Start date': 'تاريخ البداية',
  Supplier: 'المورد',
  To: 'إلى',
  'To warehouse': 'إلى المخزن',
  'Top products (by units sold)': 'أعلى المنتجات (بالكمية المباعة)',
  'Trial balance': 'ميزان المراجعة',
  Type: 'النوع',
  'Unit (e.g. pcs, kg)': 'الوحدة (مثل: قطعة، كجم)',
  'Unit cost': 'تكلفة الوحدة',
  'Unit price': 'سعر الوحدة',
  Units: 'الوحدات',
  User: 'المستخدم',
  Users: 'المستخدمون',
  Warehouse: 'المخزن',
  When: 'التاريخ',
  'Your full name': 'اسمك الكامل',

  // ---- button labels ----
  'Add component': 'إضافة مكوّن',
  'Add item': 'إضافة صنف',
  'Add line': 'إضافة سطر',
  Approve: 'اعتماد',
  Assign: 'تعيين',
  Balances: 'الأرصدة',
  'Complete (produces output)': 'إكمال (إنتاج الناتج)',
  'Confirm (ships stock)': 'تأكيد (صرف المخزون)',
  'Confirm receipt': 'تأكيد الاستلام',
  'Create BOM': 'إنشاء قائمة المكونات',
  'Create order': 'إنشاء الأمر',
  'Create return': 'إنشاء مرتجع',
  Create: 'إنشاء',
  'Edit permissions': 'تعديل الصلاحيات',
  Invite: 'دعوة',
  'Mark paid': 'تسجيل الدفع',
  Movements: 'الحركات',
  'New BOM': 'قائمة مكونات جديدة',
  'New entry': 'قيد جديد',
  'New order': 'أمر جديد',
  Open: 'فتح',
  'Post entry': 'ترحيل القيد',
  'Receive goods': 'استلام البضاعة',
  Record: 'تسجيل',
  Reject: 'رفض',
  Remove: 'إزالة',
  Rename: 'إعادة تسمية',
  Return: 'مرتجع',
  Reverse: 'عكس القيد',
  Revoke: 'سحب',
  'Run payroll': 'تشغيل المرتبات',
  'Start (consumes materials)': 'بدء (صرف الخامات)',
  'Sign in to Nexus ERP': 'تسجيل الدخول إلى Nexus ERP',
  'No company yet?': 'ليس لديك شركة بعد؟',
  'Create one': 'أنشئ واحدة',
  'Create company': 'إنشاء الشركة',
  'Have an account?': 'لديك حساب؟',
  'Sales per day (last 30 days)': 'المبيعات اليومية (آخر 30 يومًا)',
  Light: 'فاتح',
  Dark: 'داكن',
  None: 'بدون',
  'Choose...': 'اختر...',
  'No branch': 'بدون فرع',
  'All employees': 'كل الموظفين',
  'From warehouse...': 'من مخزن...',
};

const LangCtx = createContext<{ lang: Lang; setLang(l: Lang): void; t(s: string): string }>({
  lang: 'en', setLang: () => {}, t: (s) => s,
});

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('lang') === 'ar' ? 'ar' : 'en'));
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    localStorage.setItem('lang', lang);
  }, [lang]);
  const t = (s: string) => (lang === 'ar' ? (AR[s] ?? s) : s);
  return <LangCtx.Provider value={{ lang, setLang, t }}>{children}</LangCtx.Provider>;
}

export const useT = () => useContext(LangCtx);

const DarkCtx = createContext<{ dark: boolean; toggle(): void }>({ dark: false, toggle: () => {} });

export function DarkProvider({ children }: { children: ReactNode }) {
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem('theme');
    return saved ? saved === 'dark' : window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('theme', dark ? 'dark' : 'light');
  }, [dark]);
  return <DarkCtx.Provider value={{ dark, toggle: () => setDark((d) => !d) }}>{children}</DarkCtx.Provider>;
}

export const useDark = () => useContext(DarkCtx);

// Small toggle pair shown in the layout header and on the auth pages.
export function PrefsToggles() {
  const { lang, setLang, t } = useT();
  const { dark, toggle } = useDark();
  return <span className="flex items-center gap-2 text-xs">
    <button onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')} className="rounded border border-slate-300 px-2 py-1 dark:border-slate-600 dark:text-slate-200">
      {lang === 'ar' ? 'English' : 'عربي'}</button>
    <button onClick={toggle} className="rounded border border-slate-300 px-2 py-1 dark:border-slate-600 dark:text-slate-200">
      {dark ? t('Light') : t('Dark')}</button>
    <span className="sr-only">{t('Settings')}</span></span>;
}
