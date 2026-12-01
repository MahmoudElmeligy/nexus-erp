import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../services/api';
import { Paged, PoItem, Product, PurchaseOrder, Receipt, Supplier, Warehouse } from '../../services/types';
import { Badge, Btn, DataTable, ErrText, Field, Modal, PageHead, Pager, fmt, fmtDate, inputCls, toNum, toStr, useCan } from '../../components/ui';
import { useT } from '../../i18n';

// ---------------- Suppliers ----------------

export function SuppliersPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const canManage = useCan('suppliers:manage');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Supplier | null | 'new'>(null);
  const suppliers = useQuery({ queryKey: ['suppliers', search], queryFn: () => api<Supplier[]>(`/suppliers${search ? `?search=${encodeURIComponent(search)}` : ''}`) });
  const remove = useMutation({ mutationFn: (id: string) => api(`/suppliers/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['suppliers'] }) });
  return <div>
    <PageHead title="Suppliers">{canManage && <Btn onClick={() => setEditing('new')}>New supplier</Btn>}</PageHead>
    <input className={`${inputCls} mb-3 max-w-xs`} placeholder={t('Search by name, email or phone')} value={search} onChange={(e) => setSearch(e.target.value)} />
    <DataTable rows={suppliers.data} cols={[
      { head: 'Name', cell: (s) => s.name },
      { head: 'Email', cell: (s) => s.email ?? '-' },
      { head: 'Phone', cell: (s) => s.phone ?? '-' },
      ...(canManage ? [{ head: '', cell: (s: Supplier) => <span className="flex gap-2"><Btn variant="ghost" onClick={() => setEditing(s)}>Edit</Btn><Btn variant="danger" onClick={() => remove.mutate(s.id)}>Delete</Btn></span> }] : []),
    ]} />
    {editing && <SupplierForm initial={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
  </div>;
}

function SupplierForm({ initial, onClose }: { initial: Supplier | null; onClose(): void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [f, setF] = useState({ name: initial?.name ?? '', email: initial?.email ?? '', phone: initial?.phone ?? '' });
  const save = useMutation({
    mutationFn: () => initial
      ? api(`/suppliers/${initial.id}`, { method: 'PATCH', body: JSON.stringify({ name: f.name, email: toStr(f.email), phone: toStr(f.phone) }) })
      : api('/suppliers', { method: 'POST', body: JSON.stringify({ name: f.name, email: toStr(f.email), phone: toStr(f.phone) }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['suppliers'] }); onClose(); } });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return <Modal title={initial ? 'Edit supplier' : 'New supplier'} onClose={onClose}>
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-3">
      <Field label="Name"><input className={inputCls} value={f.name} onChange={set('name')} required minLength={2} /></Field>
      <Field label="Email"><input className={inputCls} type="email" value={f.email} onChange={set('email')} /></Field>
      <Field label="Phone"><input className={inputCls} value={f.phone} onChange={set('phone')} /></Field>
      <Btn type="submit" disabled={save.isPending}>{initial ? 'Save changes' : 'Create supplier'}</Btn><ErrText error={save.error} />
    </form></Modal>;
}

// ---------------- Purchase orders ----------------

// One editable line inside the new-order form.
interface LineDraft { productId: string; quantity: string; unitCost: string }

function NewPoForm({ suppliers, products, onClose }: { suppliers: Supplier[]; products: Product[]; onClose(): void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [supplierId, setSupplierId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([{ productId: '', quantity: '', unitCost: '' }]);
  const save = useMutation({
    mutationFn: () => api('/purchase-orders', { method: 'POST', body: JSON.stringify({
      supplierId, notes: toStr(notes),
      items: lines.map((l) => ({ productId: l.productId, quantity: Number(l.quantity), unitCost: Number(l.unitCost) })) }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['purchase-orders'] }); onClose(); } });
  const setLine = (i: number, k: keyof LineDraft, v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const valid = supplierId && lines.every((l) => l.productId && Number(l.quantity) > 0 && Number(l.unitCost) >= 0);
  return <Modal title="New purchase order" onClose={onClose} wide>
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-3">
      <Field label="Supplier"><select className={inputCls} value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required><option value="">{t('Choose...')}</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      <Field label="Notes (optional)"><input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <p className="text-sm font-semibold">Items</p>
      {lines.map((l, i) => <div key={i} className="flex items-end gap-2">
        <Field label="Product"><select className={inputCls} value={l.productId} onChange={(e) => setLine(i, 'productId', e.target.value)} required><option value="">{t('Choose...')}</option>{products.map((p) => <option key={p.id} value={p.id}>{p.sku} - {p.name}</option>)}</select></Field>
        <Field label="Qty"><input className={inputCls} type="number" step="0.001" min="0.001" value={l.quantity} onChange={(e) => setLine(i, 'quantity', e.target.value)} required /></Field>
        <Field label="Unit cost"><input className={inputCls} type="number" step="0.01" min="0" value={l.unitCost} onChange={(e) => setLine(i, 'unitCost', e.target.value)} required /></Field>
        <Btn variant="danger" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</Btn></div>)}
      <Btn variant="ghost" onClick={() => setLines([...lines, { productId: '', quantity: '', unitCost: '' }])}>Add item</Btn>
      <div><Btn type="submit" disabled={!valid || save.isPending}>Create order</Btn><ErrText error={save.error} /></div>
    </form></Modal>;
}

function PoDetail({ id, warehouses, products, onClose }: { id: string; warehouses: Warehouse[]; products: Product[]; onClose(): void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const canManage = useCan('purchasing:manage');
  const canReceive = useCan('purchasing:receive');
  const [receiving, setReceiving] = useState(false);
  const [warehouseId, setWarehouseId] = useState('');
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const po = useQuery({ queryKey: ['po', id], queryFn: () => api<PurchaseOrder>(`/purchase-orders/${id}`) });
  const act = useMutation({
    mutationFn: (action: 'approve' | 'cancel') => api(`/purchase-orders/${id}/${action}`, { method: 'POST', body: '{}' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['purchase-orders'] }); qc.invalidateQueries({ queryKey: ['po', id] }); } });
  const receive = useMutation({
    mutationFn: () => api(`/purchase-orders/${id}/receive`, { method: 'POST', body: JSON.stringify({
      warehouseId, items: Object.entries(qtys).filter(([, q]) => Number(q) > 0).map(([poItemId, q]) => ({ poItemId, quantity: Number(q) })) }) }),
    onSuccess: () => { setReceiving(false); qc.invalidateQueries(); } });
  if (!po.data) return <Modal title="Purchase order" onClose={onClose} wide><p>Loading...</p></Modal>;
  const o = po.data;
  const product = (pid: string) => products.find((p) => p.id === pid);
  const remaining = (itemId: string) => { const it = o.items?.find((i) => i.id === itemId); return it ? it.quantity - it.receivedQuantity : 0; };
  return <Modal title={`Purchase order #${o.number}`} onClose={onClose} wide>
    <p className="mb-3 text-sm">{t('Status')}: <Badge status={o.status} /> - {t('Total')}: {fmt(o.total)} - {t('Created')} {fmtDate(o.createdAt)}{o.notes ? ` - ${o.notes}` : ''}</p>
    <DataTable rows={o.items ?? []} cols={[
      { head: 'Product', cell: (i) => `${product(i.productId)?.sku ?? ''} ${product(i.productId)?.name ?? i.productId.slice(0, 8)}` },
      { head: 'Ordered', cell: (i) => fmt(i.quantity) },
      { head: 'Received', cell: (i) => fmt(i.receivedQuantity) },
      { head: 'Unit cost', cell: (i) => fmt(i.unitCost) },
      ...(receiving ? [{ head: 'Receive now', cell: (i: PoItem) => <input className={inputCls} type="number" step="0.001" min="0" max={remaining(i.id)} placeholder={`max ${remaining(i.id)}`} value={qtys[i.id] ?? ''} onChange={(e) => setQtys({ ...qtys, [i.id]: e.target.value })} /> }] : []),
    ]} />
    <div className="mt-4 flex flex-wrap gap-2">
      {canManage && o.status === 'DRAFT' && <Btn onClick={() => act.mutate('approve')}>Approve</Btn>}
      {canManage && ['DRAFT', 'APPROVED'].includes(o.status) && <Btn variant="danger" onClick={() => act.mutate('cancel')}>Cancel</Btn>}
      {canReceive && ['APPROVED', 'PARTIALLY_RECEIVED'].includes(o.status) && !receiving && <Btn onClick={() => setReceiving(true)}>Receive goods</Btn>}
      {receiving && <><select className={inputCls} style={{ maxWidth: 220 }} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}><option value="">Into warehouse...</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
        <Btn disabled={!warehouseId || receive.isPending} onClick={() => receive.mutate()}>Confirm receipt</Btn></>}
    </div>
    <ErrText error={act.error} /><ErrText error={receive.error} />
  </Modal>;
}

export function PurchaseOrdersPage() {
  const { t } = useT();
  const canManage = useCan('purchasing:manage');
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
  const orders = useQuery({ queryKey: ['purchase-orders', page, status], queryFn: () => api<Paged<PurchaseOrder>>(`/purchase-orders?page=${page}&pageSize=20${status ? `&status=${status}` : ''}`) });
  const suppliers = useQuery({ queryKey: ['suppliers'], queryFn: () => api<Supplier[]>('/suppliers') });
  const products = useQuery({ queryKey: ['products-all'], queryFn: () => api<Paged<Product>>('/products?pageSize=100') });
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => api<Warehouse[]>('/warehouses') });
  const supplierName = (id: string) => suppliers.data?.find((s) => s.id === id)?.name ?? id.slice(0, 8);
  return <div>
    <PageHead title="Purchase orders">{canManage && <Btn onClick={() => setCreating(true)}>New order</Btn>}</PageHead>
    <select className={`${inputCls} mb-3 max-w-xs`} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
      <option value="">{t('All statuses')}</option>{['DRAFT', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'].map((s) => <option key={s}>{s}</option>)}</select>
    <DataTable rows={orders.data?.items} cols={[
      { head: '#', cell: (o) => o.number },
      { head: 'Supplier', cell: (o) => supplierName(o.supplierId) },
      { head: 'Status', cell: (o) => <Badge status={o.status} /> },
      { head: 'Total', cell: (o) => fmt(o.total) },
      { head: 'Created', cell: (o) => fmtDate(o.createdAt) },
      { head: '', cell: (o) => <Btn variant="ghost" onClick={() => setDetail(o.id)}>Open</Btn> },
    ]} />
    <Pager page={page} pageSize={20} total={orders.data?.total ?? 0} onPage={setPage} />
    {creating && <NewPoForm suppliers={suppliers.data ?? []} products={products.data?.items ?? []} onClose={() => setCreating(false)} />}
    {detail && <PoDetail id={detail} warehouses={warehouses.data ?? []} products={products.data?.items ?? []} onClose={() => setDetail(null)} />}
  </div>;
}

// ---------------- Goods receipts ----------------

export function ReceiptsPage() {
  const receipts = useQuery({ queryKey: ['receipts'], queryFn: () => api<Receipt[]>('/goods-receipts') });
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => api<Warehouse[]>('/warehouses') });
  const products = useQuery({ queryKey: ['products-all'], queryFn: () => api<Paged<Product>>('/products?pageSize=100') });
  const wh = (id: string) => warehouses.data?.find((w) => w.id === id)?.name ?? id.slice(0, 8);
  const sku = (id: string) => products.data?.items.find((p) => p.id === id)?.sku ?? id.slice(0, 8);
  return <div>
    <PageHead title="Goods receipts" />
    <DataTable rows={receipts.data} cols={[
      { head: 'When', cell: (r) => new Date(r.createdAt).toLocaleString() },
      { head: 'Warehouse', cell: (r) => wh(r.warehouseId) },
      { head: 'Items', cell: (r) => r.items.map((i) => `${sku(i.productId)} x${fmt(i.quantity)}`).join(', ') },
    ]} />
  </div>;
}
