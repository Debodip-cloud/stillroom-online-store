import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDown, ArrowLeft, ArrowRight, CheckCircle2, Minus, Plus, ShoppingBag, SlidersHorizontal, Trash2 } from 'lucide-react';
import { Staff } from './staff';
import { api, categories, message, money, newCart, orderNumber, readCart, saveCart, type Order, type Product } from './model';
import './styles.css';

type Page = 'shop' | 'cart' | 'receipt' | 'staff';

export function Photo({ photo, className = '' }: { photo: number; className?: string }) {
  return <div className={`photo photo-${photo} ${className}`} aria-hidden="true" />;
}

function App() {
  const [page, setPage] = useState<Page>('shop');
  const [catalog, setCatalog] = useState<Product[]>();
  const [cart, setCart] = useState(readCart);
  const [category, setCategory] = useState('All products');
  const [order, setOrder] = useState<Order>();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [checkoutError, setCheckoutError] = useState('');
  const [notice, setNotice] = useState('');
  const inFlight = useRef(false);
  const cartSize = cart.items.reduce((count, item) => count + item.quantity, 0);

  async function refresh() {
    setLoading(true);
    setCatalogError('');
    try { setCatalog(await api<Product[]>('/products')); }
    catch (reason) { setCatalogError(message(reason)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, []);

  function navigate(next: Page) {
    if (inFlight.current) return;
    setNotice('');
    setPage(next);
    window.scrollTo(0, 0);
    if (next === 'shop' || next === 'cart') void refresh();
  }

  function setQuantity(id: number, quantity: number) {
    if (inFlight.current) return;
    const current = cart.items.find(item => item.productId === id)?.quantity ?? 0;
    if (quantity === current) return;
    if (!current && cart.items.length >= 50) { setNotice('Your bag can hold up to 50 different products.'); return; }
    const items = cart.items.filter(item => item.productId !== id);
    if (quantity > 0) items.push({ productId: id, quantity });
    const next = newCart(items);
    setCart(next);
    saveCart(next);
    setCheckoutError('');
  }

  async function checkout() {
    if (inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    setCheckoutError('');
    try {
      const attempt = { ...cart, attempted: true };
      setCart(attempt);
      saveCart(attempt);
      const result = await api<Order>('/checkout', 'POST', { key: attempt.key, items: attempt.items });
      const empty = newCart();
      setCart(empty);
      saveCart(empty);
      setOrder(result);
      setPage('receipt');
      window.scrollTo(0, 0);
    } catch (reason) { setCheckoutError(message(reason)); await refresh(); }
    finally {
      setSubmitting(false);
      inFlight.current = false;
    }
  }

  const productById = new Map(catalog?.map(product => [product.id, product]));
  const total = cart.items.reduce((sum, item) => sum + (productById.get(item.productId)?.pricePence ?? 0) * item.quantity, 0);
  const hasUnavailable = cart.items.some(item => !productById.has(item.productId));
  const products = catalog?.filter(product => category === 'All products' || category === product.category);

  return <>
    <header className="header"><div className="shell header-inner">
      <button className="wordmark" onClick={() => navigate('shop')} aria-label="Stillroom home">stillroom<span>.</span></button>
      <nav aria-label="Main navigation">
        <button onClick={() => navigate('shop')} aria-current={page === 'shop' ? 'page' : undefined}>Shop</button>
        <button onClick={() => navigate('staff')} aria-current={page === 'staff' ? 'page' : undefined}><SlidersHorizontal size={16} aria-hidden="true" /> Staff</button>
        <button className="bag-button" onClick={() => navigate('cart')} aria-current={page === 'cart' ? 'page' : undefined}><ShoppingBag size={18} aria-hidden="true" /> Bag <span>{cartSize}</span></button>
      </nav>
    </div></header>
    <main className="shell content">
      {page === 'shop' && <>
        <section className="hero">
          <div className="hero-copy">
            <h1>Make room<br />for good work.</h1>
            <p>Desk accessories that organise cables, lift your screen, and light your workspace.</p>
            <a className="button primary hero-button" href="#products">Explore the collection <ArrowDown size={17} aria-hidden="true" /></a>
          </div>
          <div className="hero-image"><Photo photo={0} /></div>
        </section>
        <section id="products" className="catalog" aria-labelledby="products-title">
          <div className="section-heading"><h2 id="products-title">Shop desk accessories</h2>
            <div className="filters" aria-label="Product categories">{['All products', ...categories].map(value => <button key={value} aria-pressed={category === value} onClick={() => setCategory(value)}>{value}</button>)}</div>
          </div>
          {notice && <p className="feedback" role="status">{notice}</p>}
          {catalogError && <div className="error" role="alert">{catalogError} <button onClick={refresh}>Retry</button></div>}
          {loading && !catalog && <p role="status">Loading products…</p>}
          {products?.length === 0 && <p>No products in this category.</p>}
          <div className="product-grid">{products?.map(product => {
            const count = cart.items.find(item => item.productId === product.id)?.quantity ?? 0;
            const cap = Math.min(99, product.stock);
            return <article key={product.id} className="product">
              <Photo photo={product.photo} />
              <div className="product-meta"><span>{product.category}</span><strong>{money(product.pricePence)}</strong></div>
              <h3>{product.name}</h3><p>{product.description}</p>
              <button className="button outline" aria-label={`Add ${product.name} to bag`} disabled={count >= cap}
                onClick={() => {
                  if (!count && cart.items.length >= 50) { setNotice('Your bag can hold up to 50 different products.'); return; }
                  setQuantity(product.id, count + 1);
                  setNotice(`${product.name} added to your bag.`);
                }}>{product.stock === 0 ? 'Sold out' : count >= cap ? 'Limit in bag reached' : 'Add to bag'}<Plus size={17} aria-hidden="true" /></button>
            </article>;
          })}</div>
        </section>
      </>}
      {page === 'cart' && <>
        <button className="back" onClick={() => navigate('shop')} disabled={submitting}><ArrowLeft size={17} aria-hidden="true" /> Continue shopping</button>
        <h1 className="page-title">Your bag</h1>
        {cart.items.length === 0 ? <p className="panel">Your bag is empty.</p> : <>
          {catalogError && <div className="error" role="alert">{catalogError} <button onClick={refresh}>Retry</button></div>}
          {loading && !catalog ? <p role="status">Loading your bag…</p> : <div className="cart-layout">
            <div className="panel cart-lines">{cart.items.map(item => {
              const product = productById.get(item.productId);
              return <article className="cart-line" key={item.productId}>
                {product && <Photo photo={product.photo} />}
                <div><h2>{product?.name ?? 'Unavailable product'}</h2><p>{product ? money(product.pricePence) : cart.attempted ? 'You can retry your previous checkout.' : 'Remove this item to continue.'}</p></div>
                <div className="quantity">
                  <button aria-label={`Decrease quantity of ${product?.name ?? 'product'}`} disabled={submitting} onClick={() => setQuantity(item.productId, item.quantity - 1)}><Minus size={15} /></button>
                  <span aria-label="Quantity">{item.quantity}</span>
                  <button aria-label={`Increase quantity of ${product?.name ?? 'product'}`} disabled={submitting || !product || item.quantity >= Math.min(product.stock, 99)} onClick={() => setQuantity(item.productId, item.quantity + 1)}><Plus size={15} /></button>
                  <button aria-label={`Remove ${product?.name ?? 'product'}`} disabled={submitting} onClick={() => setQuantity(item.productId, 0)}><Trash2 size={16} /></button>
                </div>
              </article>;
            })}</div>
            <section className="panel summary"><h2>Order summary</h2>
              <p className="total"><span>Estimated total</span><strong>{money(total)}</strong></p>
              <p>Demo checkout. No payment or delivery details are collected.</p>
              {checkoutError && <p className="error" role="alert">{checkoutError}</p>}
              <button className="button primary" disabled={submitting || (!cart.attempted && (!catalog || Boolean(catalogError) || hasUnavailable))} onClick={checkout}>{submitting ? 'Placing order…' : 'Place demo order'}<ArrowRight size={18} aria-hidden="true" /></button>
            </section>
          </div>}
        </>}
      </>}
      {page === 'receipt' && order && <section className="panel receipt">
        <CheckCircle2 size={32} aria-hidden="true" /><h1>Order placed</h1>
        <p>Order {orderNumber(order.id)} has been added to the staff dashboard.</p>
        <ul>{order.items.map(item => <li key={item.productId}><span>{item.quantity} × {item.name}</span><strong>{money(item.unitPricePence * item.quantity)}</strong></li>)}</ul>
        <p className="total"><span>Order total</span><strong>{money(order.totalPence)}</strong></p>
        <button className="button primary" onClick={() => navigate('shop')}>Back to shop <ArrowRight size={17} aria-hidden="true" /></button>
      </section>}
      {page === 'staff' && <Staff />}
    </main>
    <footer className="shell footer"><strong>stillroom.</strong><span>Demo store · Prices in GBP</span></footer>
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
