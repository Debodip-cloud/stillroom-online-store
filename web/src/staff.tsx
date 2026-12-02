import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, LogOut, Plus, RefreshCw } from 'lucide-react';
import { ApiError, api, categories, message, money, orderNumber, orderStatuses, photoNames, type Order, type Product } from './model';

type Tab = 'orders' | 'products';
type Editor = Product | 'new';
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

export function Staff() {
  const [signedIn, setSignedIn] = useState<boolean>();
  const [tab, setTab] = useState<Tab>('orders');
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [editor, setEditor] = useState<Editor>();
  const [filter, setFilter] = useState('All statuses');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  function report(reason: unknown) {
    if (reason instanceof ApiError && reason.status === 401) {
      setSignedIn(false);
      setEditor(undefined);
      setOrders([]);
      setProducts([]);
    } else setError(message(reason));
  }
  useEffect(() => {
    void api('/staff/me').then(() => setSignedIn(true)).catch(report);
  }, []);

  async function load(selected: Tab) {
    setLoading(true);
    try {
      if (selected === 'orders') setOrders(await api<Order[]>('/staff/orders'));
      else setProducts(await api<Product[]>('/staff/products'));
    } catch (reason) { report(reason); }
    finally { setLoading(false); }
  }
  useEffect(() => { if (signedIn) void load(tab); }, [signedIn, tab]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setError('');
    setBusy(true);
    try {
      await api('/staff/login', 'POST', { code: fields.get('code') });
      setSignedIn(true);
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status === 401 ? 'The staff access code was incorrect.' : message(reason));
    } finally { setBusy(false); }
  }

  async function signOut() {
    setBusy(true);
    setError('');
    try {
      await api('/staff/logout', 'POST');
      setSignedIn(false);
      setEditor(undefined);
      setOrders([]);
      setProducts([]);
      setNotice('');
    } catch (reason) { report(reason); }
    finally { setBusy(false); }
  }

  async function advance(order: Order) {
    const status = order.status === 'Placed' ? 'Processing' : 'Shipped';
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/staff/orders/${order.id}/status`, 'PUT', { status });
      await load('orders');
      setNotice(`${orderNumber(order.id)} marked ${status.toLowerCase()}.`);
    } catch (reason) { report(reason); }
    finally { setBusy(false); }
  }

  async function saveProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const existing = editor !== 'new' ? editor : undefined;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(existing ? `/staff/products/${existing.id}` : '/staff/products', existing ? 'PUT' : 'POST', {
        name: fields.get('name'), description: fields.get('description'), category: fields.get('category'),
        pricePence: Math.round(Number(fields.get('price')) * 100), stock: Number(fields.get('stock')),
        photo: Number(fields.get('photo')), active: fields.has('active'), version: existing?.version ?? 0,
      });
      setEditor(undefined);
      await load('products');
      setNotice(existing ? 'Product updated.' : 'Product added.');
    } catch (reason) { report(reason); }
    finally { setBusy(false); }
  }

  if (signedIn === undefined) return <p role={error ? 'alert' : 'status'}>{error || 'Checking sign-in…'}</p>;
  if (!signedIn) return <section className="panel staff-login">
    <h1>Staff sign-in</h1><p>Sign in to manage products and process orders.</p>
    <form onSubmit={signIn} className="form">
      <label>Staff access code<input type="password" name="code" required maxLength={256} autoComplete="current-password" /></label>
      <button className="button primary" disabled={busy}>Sign in <ArrowRight size={17} aria-hidden="true" /></button>
    </form>
    {error && <p className="error" role="alert">{error}</p>}
  </section>;

  const visibleOrders = orders.filter(order => filter === 'All statuses' || order.status === filter);
  const product = editor && editor !== 'new' ? editor : undefined;
  return <>
    <div className="section-heading staff-header"><h1 className="page-title">Staff dashboard</h1><button className="button outline" disabled={busy} onClick={signOut}><LogOut size={17} aria-hidden="true" /> Sign out</button></div>
    <div className="filters staff-tabs" aria-label="Dashboard views">
      {(['orders', 'products'] as const).map(value => <button key={value} aria-pressed={tab === value} disabled={busy} onClick={() => {
        setTab(value); setEditor(undefined); setNotice(''); setError('');
      }}>{value === 'orders' ? 'Orders' : 'Products'}</button>)}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p className="feedback" role="status">{notice}</p>}
    {tab === 'orders' && <section className="panel" aria-labelledby="orders-title">
      <div className="section-heading panel-heading"><h2 id="orders-title">Orders</h2><div className="order-tools">
        <select aria-label="Filter by order status" value={filter} onChange={event => setFilter(event.target.value)}>{['All statuses', ...orderStatuses].map(value => <option key={value}>{value}</option>)}</select>
        <button className="button outline" disabled={busy || loading} onClick={() => { setError(''); void load('orders'); }}><RefreshCw size={16} aria-hidden="true" /> Refresh</button>
      </div></div>
      {loading && <p role="status">Loading orders…</p>}
      {!loading && visibleOrders.length === 0 && <p>No orders match this filter.</p>}
      <div className="order-list">{visibleOrders.map(order => <article className="order-row" key={order.id}>
        <div><h3>{orderNumber(order.id)}</h3><p>{date.format(new Date(order.createdAt))}</p></div>
        <ul>{order.items.map(item => <li key={item.productId}>{item.quantity} × {item.name} <span>{money(item.unitPricePence)} each</span></li>)}</ul>
        <strong>{money(order.totalPence)}</strong><span className={`status status-${order.status.toLowerCase()}`}>{order.status}</span>
        {order.status !== 'Shipped' && <button className="button outline" disabled={busy || loading} onClick={() => advance(order)}>{order.status === 'Placed' ? 'Start processing' : 'Mark shipped'}</button>}
      </article>)}</div>
    </section>}
    {tab === 'products' && (editor ? <section className="panel product-editor">
      <button className="back" disabled={busy} onClick={() => { setEditor(undefined); setError(''); void load('products'); }}><ArrowLeft size={16} aria-hidden="true" /> Back to products</button>
      <h2>{product ? 'Edit product' : 'Add product'}</h2>
      <form key={product ? `${product.id}:${product.version}` : 'new'} className="form" onSubmit={saveProduct}>
        <label>Name<input name="name" required minLength={2} maxLength={85} defaultValue={product?.name} /></label>
        <label>Description<textarea name="description" required minLength={5} maxLength={350} rows={3} defaultValue={product?.description} /></label>
        <div className="form-row"><label>Category<select name="category" defaultValue={product?.category}>{categories.map(value => <option key={value}>{value}</option>)}</select></label>
          <label>Catalog photo<select name="photo" defaultValue={product?.photo ?? 0}>{photoNames.map((value, index) => <option key={value} value={index}>{value}</option>)}</select></label></div>
        <div className="form-row"><label>Price (£)<input name="price" type="number" min="0.01" max="10000" step="0.01" required defaultValue={product === undefined ? '' : (product.pricePence / 100).toFixed(2)} /></label>
          <label>Stock<input name="stock" type="number" min={0} max={10000} step={1} required defaultValue={product?.stock ?? 0} /></label></div>
        <label className="checkbox"><input type="checkbox" name="active" defaultChecked={product?.active ?? true} /> Show in the shop</label>
        <button className="button primary" disabled={busy}>Save product</button>
      </form>
    </section> : <section className="panel" aria-labelledby="staff-products-title">
      <div className="section-heading panel-heading"><h2 id="staff-products-title">Products</h2><button className="button primary" onClick={() => { setError(''); setNotice(''); setEditor('new'); }}><Plus size={17} aria-hidden="true" /> Add product</button></div>
      {loading && <p role="status">Loading products…</p>}
      <div className="table-wrap"><table><thead><tr><th scope="col">Name</th><th scope="col">Price</th><th scope="col">Stock</th><th scope="col">Visibility</th><th scope="col"><span className="sr-only">Edit</span></th></tr></thead>
        <tbody>{products.map(item => <tr key={item.id}><td><strong>{item.name}</strong></td><td>{money(item.pricePence)}</td><td>{item.stock}</td><td>{item.active ? 'Visible' : 'Hidden'}</td><td><button className="button outline" aria-label={`Edit ${item.name}`} onClick={() => { setError(''); setNotice(''); setEditor(item); }}>Edit</button></td></tr>)}</tbody>
      </table></div>
    </section>)}
  </>;
}
