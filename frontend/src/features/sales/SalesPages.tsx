import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile } from '../../services/api';
import { Customer, Invoice, Paged, Product, SalesOrder, Warehouse } from '../../services/types';
import { Badge, Btn, DataTable, ErrText, Field, Modal, PageHead, Pager, fmt, fmtDate, inputCls, toStr, useCan } from '../../components/ui';
import { useT } from '../../i18n';

// ---------------- Customers ----------------

export function CustomersPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const canManage = useCan('customers:manage');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Customer | null | 'new'>(null);
  const customers = useQuery({ queryKey: ['customers', search], queryFn: () => api<Customer[]>(`/customers${search ? `?search=${encodeURIComponent(search)}` : ''}`) });
  const remove = useMutation({ mutationFn: (id: string) => api(`/customers/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['customers'] }) });
  return <div>
    <PageHead title="Customers">{canManage && <Btn onClick={() => setEditing('new')}>New customer</Btn>}</PageHead>
    <input className={`${inputCls} mb-3 max-w-xs`} placeholder={t('Search by name, email or phone')} value={search} onChange={(e) => setSearch(e.target.value)} />
    <DataTable rows={customers.data} cols={[
      { head: 'Name', cell: (c) => c.name },
      { head: 'Email', cell: (c) => c.email ?? '-' },
      { head: 'Phone', cell: (c) => c.phone ?? '-' },
      ...(canManage ? [{ head: '', cell: (c: Customer) => <span className="flex gap-2"><Btn variant="ghost" onClick={() => setEditing(c)}>Edit</Btn><Btn variant="danger" onClick={() => remove.mutate(c.id)}>Delete</Btn></span> }] : []),
    ]} />
    {editing && <CustomerForm initial={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
  </div>;
}

function CustomerForm({ initial, onClose }: { initial: Customer | null; onClose(): void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [f, setF] = useState({ name: initial?.name ?? '', email: initial?.email ?? '', phone: initial?.phone ?? '' });
  const body = () => ({ name: f.name, email: toStr(f.email), phone: toStr(f.phone) });
  const save = useMutation({
    mutationFn: () => initial ? api(`/customers/${initial.id}`, { method: 'PATCH', body: JSON.stringify(body()) }) : api('/customers', { method: 'POST', body: JSON.stringify(body()) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['customers'] }); onClose(); } });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return <Modal title={initial ? 'Edit customer' : 'New customer'} onClose={onClose}>
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-3">
      <Field label="Name"><input className={inputCls} value={f.name} onChange={set('name')} required minLength={2} /></Field>
      <Field label="Email"><input className={inputCls} type="email" value={f.email} onChange={set('email')} /></Field>
      <Field label="Phone"><input className={inputCls} value={f.phone} onChange={set('phone')} /></Field>
      <Btn type="submit" disabled={save.isPending}>{initial ? 'Save changes' : 'Create customer'}</Btn><ErrText error={save.error} />
    </form></Modal>;
}

// ---------------- Sales orders ----------------

interface LineDraft { productId: string; quantity: string; unitPrice: string }

function NewSoForm({ customers, products, onClose }: { customers: Customer[]; products: Product[]; onClose(): void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [customerId, setCustomerId] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([{ productId: '', quantity: '', unitPrice: '' }]);
  const save = useMutation({
    mutationFn: () => api('/sales-orders', { method: 'POST', body: JSON.stringify({
      customerId,
      items: lines.map((l) => ({ productId: l.productId, quantity: Number(l.quantity), ...(l.unitPrice.trim() !== '' ? { unitPrice: Number(l.unitPrice) } : {}) })) }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['sales-orders'] }); onClose(); } });
  const setLine = (i: number, k: keyof LineDraft, v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const valid = customerId && lines.every((l) => l.productId && Number(l.quantity) > 0);
  return <Modal title="New sales order" onClose={onClose} wide>
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-3">
      <Field label="Customer"><select className={inputCls} value={customerId} onChange={(e) => setCustomerId(e.target.value)} required><option value="">{t('Choose...')}</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <p className="text-sm font-semibold">Items (leave price empty to use the product's sale price)</p>
      {lines.map((l, i) => <div key={i} className="flex items-end gap-2">
        <Field label="Product"><select className={inputCls} value={l.productId} onChange={(e) => setLine(i, 'productId', e.target.value)} required><option value="">{t('Choose...')}</option>{products.map((p) => <option key={p.id} value={p.id}>{p.sku} - {p.name}</option>)}</select></Field>
        <Field label="Qty"><input className={inputCls} type="number" step="0.001" min="0.001" value={l.quantity} onChange={(e) => setLine(i, 'quantity', e.target.value)} required /></Field>
        <Field label="Unit price"><input className={inputCls} type="number" step="0.01" min="0" value={l.unitPrice} onChange={(e) => setLine(i, 'unitPrice', e.target.value)} /></Field>
        <Btn variant="danger" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</Btn></div>)}
      <Btn variant="ghost" onClick={() => setLines([...lines, { productId: '', quantity: '', unitPrice: '' }])}>Add item</Btn>
      <div><Btn type="submit" disabled={!valid || save.isPending}>Create order</Btn><ErrText error={save.error} /></div>
    </form></Modal>;
}

function SoDetail({ id, warehouses, products, onClose }: { id: string; warehouses: Warehouse[]; products: Product[]; onClose(): void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const canConfirm = useCan('sales:confirm');
  const canManage = useCan('sales:manage');
  const [warehouseId, setWarehouseId] = useState('');
  const order = useQuery({ queryKey: ['so', id], queryFn: () => api<SalesOrder>(`/sales-orders/${id}`) });
  const act = useMutation({
    mutationFn: (action: 'confirm' | 'cancel') => api(`/sales-orders/${id}/${action}`, { method: 'POST', body: JSON.stringify(action === 'confirm' ? { warehouseId } : {}) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['sales-orders'] }); qc.invalidateQueries({ queryKey: ['so', id] }); qc.invalidateQueries({ queryKey: ['invoices'] }); } });
  if (!order.data) return <Modal title="Sales order" onClose={onClose} wide><p>Loading...</p></Modal>;
  const o = order.data;
  const product = (pid: string) => products.find((p) => p.id === pid);
  return <Modal title={`Sales order #${o.number}`} onClose={onClose} wide>
    <p className="mb-3 text-sm">{t('Status')}: <Badge status={o.status} /> - {t('Total')}: {fmt(o.total)} - {t('Created')} {fmtDate(o.createdAt)}
      {o.invoice && <> - Invoice #{o.invoice.number} <Badge status={o.invoice.status} /> (paid {fmt(o.invoice.paidAmount)} of {fmt(o.invoice.total)})</>}</p>
    <DataTable rows={o.items ?? []} cols={[
      { head: 'Product', cell: (i) => `${product(i.productId)?.sku ?? ''} ${product(i.productId)?.name ?? i.productId.slice(0, 8)}` },
      { head: 'Qty', cell: (i) => fmt(i.quantity) },
      { head: 'Returned', cell: (i) => fmt(i.returnedQuantity) },
      { head: 'Unit price', cell: (i) => fmt(i.unitPrice) },
    ]} />
    <div className="mt-4 flex flex-wrap items-center gap-2">
      {canConfirm && o.status === 'DRAFT' && <>
        <select className={inputCls} style={{ maxWidth: 220 }} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}><option value="">{t('From warehouse...')}</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
        <Btn disabled={!warehouseId || act.isPending} onClick={() => act.mutate('confirm')}>Confirm (ships stock)</Btn></>}
      {canManage && o.status === 'DRAFT' && <Btn variant="danger" onClick={() => act.mutate('cancel')}>Cancel</Btn>}
    </div>
    <ErrText error={act.error} />
  </Modal>;
}

export function SalesOrdersPage() {
  const { t } = useT();
  const canManage = useCan('sales:manage');
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
  const orders = useQuery({ queryKey: ['sales-orders', page, status], queryFn: () => api<Paged<SalesOrder>>(`/sales-orders?page=${page}&pageSize=20${status ? `&status=${status}` : ''}`) });
  const customers = useQuery({ queryKey: ['customers'], queryFn: () => api<Customer[]>('/customers') });
  const products = useQuery({ queryKey: ['products-all'], queryFn: () => api<Paged<Product>>('/products?pageSize=100') });
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => api<Warehouse[]>('/warehouses') });
  const customerName = (id: string) => customers.data?.find((c) => c.id === id)?.name ?? id.slice(0, 8);
  return <div>
    <PageHead title="Sales orders">{canManage && <Btn onClick={() => setCreating(true)}>New order</Btn>}</PageHead>
    <select className={`${inputCls} mb-3 max-w-xs`} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
      <option value="">{t('All statuses')}</option>{['DRAFT', 'CONFIRMED', 'CANCELLED'].map((s) => <option key={s}>{s}</option>)}</select>
    <DataTable rows={orders.data?.items} cols={[
      { head: '#', cell: (o) => o.number },
      { head: 'Customer', cell: (o) => customerName(o.customerId) },
      { head: 'Status', cell: (o) => <Badge status={o.status} /> },
      { head: 'Total', cell: (o) => fmt(o.total) },
      { head: 'Created', cell: (o) => fmtDate(o.createdAt) },
      { head: '', cell: (o) => <Btn variant="ghost" onClick={() => setDetail(o.id)}>Open</Btn> },
    ]} />
    <Pager page={page} pageSize={20} total={orders.data?.total ?? 0} onPage={setPage} />
    {creating && <NewSoForm customers={customers.data ?? []} products={products.data?.items ?? []} onClose={() => setCreating(false)} />}
    {detail && <SoDetail id={detail} warehouses={warehouses.data ?? []} products={products.data?.items ?? []} onClose={() => setDetail(null)} />}
  </div>;
}

// ---------------- Invoices and returns ----------------

function ReturnForm({ invoice, warehouses, products, onClose }: { invoice: Invoice; warehouses: Warehouse[]; products: Product[]; onClose(): void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [warehouseId, setWarehouseId] = useState('');
  const [reason, setReason] = useState('');
  const [qtys, setQtys] = useState<Record<string, string>>({});
  // A return needs the original order's lines, so load the order first.
  const order = useQuery({ queryKey: ['so', invoice.salesOrderId], queryFn: () => api<SalesOrder>(`/sales-orders/${invoice.salesOrderId}`) });
  const save = useMutation({
    mutationFn: () => api(`/invoices/${invoice.id}/returns`, { method: 'POST', body: JSON.stringify({
      warehouseId, reason: toStr(reason),
      items: Object.entries(qtys).filter(([, q]) => Number(q) > 0).map(([soItemId, q]) => ({ soItemId, quantity: Number(q) })) }) }),
    onSuccess: () => { qc.invalidateQueries(); onClose(); } });
  const product = (pid: string) => products.find((p) => p.id === pid);
  const returnable = (order.data?.items ?? []).filter((i) => i.quantity - i.returnedQuantity > 0);
  return <Modal title={`Return against invoice #${invoice.number}`} onClose={onClose} wide>
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-3">
      <Field label="Back into warehouse"><select className={inputCls} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} required><option value="">{t('Choose...')}</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
      <Field label="Reason (optional)"><input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      {!order.data ? <p>Loading order lines...</p> : <DataTable rows={returnable} empty="Nothing left to return" cols={[
        { head: 'Product', cell: (i) => `${product(i.productId)?.sku ?? ''} ${product(i.productId)?.name ?? i.productId.slice(0, 8)}` },
        { head: 'Returnable', cell: (i) => fmt(i.quantity - i.returnedQuantity) },
        { head: 'Return qty', cell: (i) => <input className={inputCls} type="number" step="0.001" min="0" max={i.quantity - i.returnedQuantity} value={qtys[i.id] ?? ''} onChange={(e) => setQtys({ ...qtys, [i.id]: e.target.value })} /> },
      ]} />}
      <Btn type="submit" disabled={!warehouseId || save.isPending || !Object.values(qtys).some((q) => Number(q) > 0)}>Create return</Btn><ErrText error={save.error} />
    </form></Modal>;
}

export function InvoicesPage() {
  const canReturn = useCan('sales:return');
  const canExport = useCan('reports:read');
  const [returning, setReturning] = useState<Invoice | null>(null);
  const [exportError, setExportError] = useState('');
  const invoices = useQuery({ queryKey: ['invoices'], queryFn: () => api<Invoice[]>('/invoices') });
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => api<Warehouse[]>('/warehouses') });
  const products = useQuery({ queryKey: ['products-all'], queryFn: () => api<Paged<Product>>('/products?pageSize=100') });
  return <div>
    <PageHead title="Invoices">{canExport && <Btn variant="ghost" onClick={() => { setExportError(''); downloadFile('/reports/export/invoices', 'invoices.csv').catch((e) => setExportError((e as Error).message)); }}>Export CSV</Btn>}</PageHead>
    <ErrText error={exportError} />
    <DataTable rows={invoices.data} cols={[
      { head: '#', cell: (i) => i.number },
      { head: 'Status', cell: (i) => <Badge status={i.status} /> },
      { head: 'Total', cell: (i) => fmt(i.total) },
      { head: 'Paid', cell: (i) => fmt(i.paidAmount) },
      { head: 'Issued', cell: (i) => fmtDate(i.issuedAt) },
      ...(canReturn ? [{ head: '', cell: (i: Invoice) => <Btn variant="ghost" onClick={() => setReturning(i)}>Return</Btn> }] : []),
    ]} />
    {returning && <ReturnForm invoice={returning} warehouses={warehouses.data ?? []} products={products.data?.items ?? []} onClose={() => setReturning(null)} />}
  </div>;
}
