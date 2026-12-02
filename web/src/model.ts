export const categories = ['Surfaces', 'Accessories', 'Lighting'];
export const photoNames = ['Desk mat', 'Laptop stand', 'Keyboard', 'Cable pouch', 'Mouse', 'Desk lamp'];
export const orderStatuses = ['Placed', 'Processing', 'Shipped'];
export type Product = {
  id: number; name: string; description: string; category: string; pricePence: number;
  stock: number; photo: number; active: boolean; version: number;
};
export type CartLine = { productId: number; quantity: number };
export type Cart = { key: string; items: CartLine[]; attempted?: boolean };
export type Order = {
  id: number; status: string; totalPence: number; createdAt: string;
  items: { productId: number; name: string; unitPricePence: number; quantity: number }[];
};

const currency = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
export const money = (pence: number) => currency.format(pence / 100);
export const orderNumber = (id: number) => `SR-${String(id).padStart(4, '0')}`;
export const message = (reason: unknown) => reason instanceof Error ? reason.message : 'Something went wrong. Try again.';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export async function api<T>(path: string, method = 'GET', data?: object): Promise<T> {
  const response = await fetch('/api' + path, {
    method,
    headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json', 'X-Stillroom-Request': '1' },
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new ApiError(response.status, payload?.message ?? 'The request could not be completed.');
  }
  return response.status === 204 ? undefined as T : response.json();
}

const cartStorage = 'stillroom.cart.v1';
export function newCart(items: CartLine[] = []): Cart { return { key: crypto.randomUUID(), items }; }
export function readCart(): Cart {
  try {
    const previous = JSON.parse(localStorage.getItem(cartStorage) ?? 'null') as Cart | null;
    if (previous && typeof previous.key === 'string' &&
        /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(previous.key) &&
        Array.isArray(previous.items) && previous.items.length <= 50 && previous.items.every(item =>
          Number.isInteger(item.productId) && item.productId > 0 && Number.isInteger(item.quantity) &&
          item.quantity > 0 && item.quantity <= 99) &&
        new Set(previous.items.map(item => item.productId)).size === previous.items.length) return previous;
  } catch {
    // An older or unavailable browser store can be replaced with a fresh cart.
  }
  return newCart();
}
export function saveCart(cart: Cart) {
  try { localStorage.setItem(cartStorage, JSON.stringify(cart)); }
  catch { /* The active tab retains the cart when browser storage is unavailable. */ }
}
