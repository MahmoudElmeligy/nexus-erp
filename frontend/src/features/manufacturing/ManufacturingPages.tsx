import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../services/api';
import { Bom, Paged, Product, ProductionOrder, Warehouse } from '../../services/types';
import { Badge, Btn, DataTable, ErrText, Field, Modal, PageHead, Pager, fmt, fmtDate, inputCls, useCan } from '../../components/ui';
import { useT } from '../../i18n';

// ---------------- Bills of materials ----------------

interface CompDraft { productId: string; quantity: string }

function NewBomForm({ products, onClose }: { products: Product[]; onClose(): void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [f, setF] = useState({ productId: '', name: '', outputQuantity: '1' });
  const [comps, setComps] = useState<CompDraft[]>([{ productId: '', quantity: '' }]);
  const save = useMutation({
    mutationFn: () => api('/boms', { method: 'POST', body: JSON.stringify({
      productId: f.productId, name: f.name, outputQuantity: Number(f.outputQuantity),
      components: comps.map((c) => ({ productId: c.productId, quantity: Number(c.quantity) })) }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['boms'] }); onClose(); } });
  const setComp = (i: number, k: keyof CompDraft, v: string) => setComps(comps.map((c, j) => (j === i ? { ...c, [k]: v } : c)));
  const valid = f.productId && f.name.trim().length >= 2 && Number(f.outputQuantity) > 0 && comps.every((c) => c.productId && Number(c.quantity) > 0);
  return <Modal title="New bill of materials" onClose={onClose} wide>
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Produces product"><select className={inputCls} value={f.productId} onChange={(e) => setF({ ...f, productId: e.target.value })} required><option value="">{t('Choose...')}</option>{products.map((p) => <option key={p.id} value={p.id}>{p.sku} - {p.name}</option>)}</select></Field>
        <Field label="Name"><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} /></Field>
        <Field label="Output per batch"><input className={inputCls} type="number" step="0.001" min="0.001" value={f.outputQuantity} onChange={(e) => setF({ ...f, outputQuantity: e.target.value })} required /></Field></div>
      <p className="text-sm font-semibold">Components (per batch)</p>
      {comps.map((c, i) => <div key={i} className="flex items-end gap-2">
        <Field label="Component"><select className={inputCls} value={c.productId} onChange={(e) => setComp(i, 'productId', e.target.value)} required><option value="">{t('Choose...')}</option>{products.filter((p) => p.id !== f.productId).map((p) => <option key={p.id} value={p.id}>{p.sku} - {p.name}</option>)}</select></Field>
        <Field label="Qty"><input className={inputCls} type="number" step="0.001" min="0.001" value={c.quantity} onChange={(e) => setComp(i, 'quantity', e.target.value)} required /></Field>
        <Btn variant="danger" disabled={comps.length === 1} onClick={() => setComps(comps.filter((_, j) => j !== i))}>Remove</Btn></div>)}
      <Btn variant="ghost" onClick={() => setComps([...comps, { productId: '', quantity: '' }])}>Add component</Btn>
      <div><Btn type="submit" disabled={!valid || save.isPending}>Create BOM</Btn><ErrText error={save.error} /></div>
    </form></Modal>;
}

export function BomsPage() {
  const canManage = useCan('manufacturing:manage');
  const [creating, setCreating] = useState(false);
  const boms = useQuery({ queryKey: ['boms'], queryFn: () => api<Bom[]>('/boms') });
  const products = useQuery({ queryKey: ['products-all'], queryFn: () => api<Paged<Product>>('/products?pageSize=100') });
  const product = (id: string) => products.data?.items.find((p) => p.id === id);
  return <div>
    <PageHead title="Bills of materials">{canManage && <Btn onClick={() => setCreating(true)}>New BOM</Btn>}</PageHead>
    <DataTable rows={boms.data} cols={[
      { head: 'Name', cell: (b) => b.name },
      { head: 'Produces', cell: (b) => `${product(b.productId)?.name ?? b.productId.slice(0, 8)} (x${fmt(b.outputQuantity)} per batch)` },
      { head: 'Components', cell: (b) => b.components.map((c) => `${product(c.productId)?.sku ?? c.productId.slice(0, 8)} x${fmt(c.quantity)}`).join(', ') },
    ]} />
    {creating && <NewBomForm products={products.data?.items ?? []} onClose={() => setCreating(false)} />}
  </div>;
}

// ---------------- Production orders ----------------

export function ProductionOrdersPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const canManage = useCan('manufacturing:manage');
  const canProduce = useCan('manufacturing:produce');
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [bomId, setBomId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [batches, setBatches] = useState('1');
  const [detail, setDetail] = useState<ProductionOrder | null>(null);
  const orders = useQuery({ queryKey: ['production-orders', page, status], queryFn: () => api<Paged<ProductionOrder>>(`/production-orders?page=${page}&pageSize=20${status ? `&status=${status}` : ''}`) });
  const boms = useQuery({ queryKey: ['boms'], queryFn: () => api<Bom[]>('/boms') });
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => api<Warehouse[]>('/warehouses') });
  const products = useQuery({ queryKey: ['products-all'], queryFn: () => api<Paged<Product>>('/products?pageSize=100') });
  const create = useMutation({
    mutationFn: () => api('/production-orders', { method: 'POST', body: JSON.stringify({ bomId, warehouseId, batches: Number(batches) }) }),
    onSuccess: () => { setCreating(false); setBomId(''); setWarehouseId(''); setBatches('1'); qc.invalidateQueries({ queryKey: ['production-orders'] }); } });
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'start' | 'complete' | 'cancel' }) => api(`/production-orders/${id}/${action}`, { method: 'POST', body: '{}' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['production-orders'] }); setDetail(null); } });
  const bomName = (id: string) => boms.data?.find((b) => b.id === id)?.name ?? id.slice(0, 8);
  const wh = (id: string) => warehouses.data?.find((w) => w.id === id)?.name ?? id.slice(0, 8);
  const sku = (id: string) => products.data?.items.find((p) => p.id === id)?.sku ?? id.slice(0, 8);
  return <div>
    <PageHead title="Production orders">{canManage && <Btn onClick={() => setCreating(true)}>New production order</Btn>}</PageHead>
    <select className={`${inputCls} mb-3 max-w-xs`} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
      <option value="">{t('All statuses')}</option>{['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].map((s) => <option key={s}>{s}</option>)}</select>
    <DataTable rows={orders.data?.items} cols={[
      { head: '#', cell: (o) => o.number },
      { head: 'BOM', cell: (o) => bomName(o.bomId) },
      { head: 'Warehouse', cell: (o) => wh(o.warehouseId) },
      { head: 'Batches', cell: (o) => fmt(o.batches) },
      { head: 'Status', cell: (o) => <Badge status={o.status} /> },
      { head: '', cell: (o) => <Btn variant="ghost" onClick={() => setDetail(o)}>Open</Btn> },
    ]} />
    <Pager page={page} pageSize={20} total={orders.data?.total ?? 0} onPage={setPage} />
    {creating && <Modal title="New production order" onClose={() => setCreating(false)}>
      <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="space-y-3">
        <Field label="Bill of materials"><select className={inputCls} value={bomId} onChange={(e) => setBomId(e.target.value)} required><option value="">{t('Choose...')}</option>{boms.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
        <Field label="Warehouse"><select className={inputCls} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} required><option value="">{t('Choose...')}</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
        <Field label="Batches"><input className={inputCls} type="number" step="0.001" min="0.001" value={batches} onChange={(e) => setBatches(e.target.value)} required /></Field>
        <Btn type="submit" disabled={create.isPending}>Create</Btn><ErrText error={create.error} />
      </form></Modal>}
    {detail && <Modal title={`Production order #${detail.number}`} onClose={() => setDetail(null)} wide>
      <p className="mb-3 text-sm">{t('Status')}: <Badge status={detail.status} /> - {t('BOM')}: {bomName(detail.bomId)} - {t('Warehouse')}: {wh(detail.warehouseId)} - {t('Batches')}: {fmt(detail.batches)} - {t('Created')} {fmtDate(detail.createdAt)}</p>
      <p className="text-sm font-semibold">Materials consumed</p>
      <DataTable rows={detail.materials} cols={[{ head: 'Product', cell: (m) => sku(m.productId) }, { head: 'Qty', cell: (m) => fmt(m.quantity) }]} />
      <p className="mt-3 text-sm font-semibold">Output produced</p>
      <DataTable rows={detail.outputs} empty="Nothing produced yet" cols={[{ head: 'Product', cell: (m) => sku(m.productId) }, { head: 'Qty', cell: (m) => fmt(m.quantity) }]} />
      {canProduce && <div className="mt-4 flex gap-2">
        {detail.status === 'PLANNED' && <Btn onClick={() => act.mutate({ id: detail.id, action: 'start' })}>Start (consumes materials)</Btn>}
        {detail.status === 'IN_PROGRESS' && <Btn onClick={() => act.mutate({ id: detail.id, action: 'complete' })}>Complete (produces output)</Btn>}
        {['PLANNED', 'IN_PROGRESS'].includes(detail.status) && <Btn variant="danger" onClick={() => act.mutate({ id: detail.id, action: 'cancel' })}>Cancel</Btn>}
      </div>}
      <ErrText error={act.error} />
    </Modal>}
  </div>;
}
