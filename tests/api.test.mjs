import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

const base = process.env.STILLROOM_API_URL ?? 'http://127.0.0.1:5091';
const code = process.env.STILLROOM_TEST_STAFF_CODE ?? 'stillroom-demo';

function request(path, { method = 'GET', cookie, data } = {}) {
  const headers = new Headers();
  if (method !== 'GET') headers.set('X-Stillroom-Request', '1');
  if (cookie) headers.set('Cookie', cookie);
  if (data) headers.set('Content-Type', 'application/json');
  return fetch(base + '/api' + path, {
    method, headers, body: data ? JSON.stringify(data) : undefined, redirect: 'manual',
  });
}

test('duplicate checkout commits one order and one stock change, preserving prices', async () => {
  assert.equal((await request('/staff/me')).status, 401);
  assert.equal((await request('/staff/orders')).status, 401);
  assert.equal((await request('/staff/login', { method: 'POST', data: { code: 'wrong' } })).status, 401);
  const login = await request('/staff/login', { method: 'POST', data: { code } });
  assert.equal(login.status, 204);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const staff = (path, method = 'GET', data) => request('/staff' + path, { cookie, method, data });

  const product = {
    name: 'Integration test mat', description: 'Used by the automated checkout test.',
    category: 'Surfaces', pricePence: 1234, stock: 3, photo: 0, active: true,
  };
  const created = await staff('/products', 'POST', product);
  assert.equal(created.status, 201);
  const id = await created.json();
  const getProduct = async () => (await (await staff('/products')).json()).find(item => item.id === id);
  const initial = await getProduct();
  const buy = (key, quantity) => request('/checkout', {
    method: 'POST',
    data: { key, items: [{ productId: id, quantity, unitPricePence: 1 }], totalPence: 1 },
  });
  const key = randomUUID();
  const responses = await Promise.all([buy(key, 2), buy(key, 2)]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 201]);
  const [first, second] = await Promise.all(responses.map(response => response.json()));
  assert.equal(first.id, second.id);
  assert.equal(first.totalPence, 2468);
  assert.equal(first.items[0].unitPricePence, 1234);
  assert.equal((await buy(key, 1)).status, 409);
  assert.equal((await getProduct()).stock, 1);
  assert.equal((await staff('/products/' + id, 'PUT', initial)).status, 409);
  const remaining = await getProduct();
  assert.equal((await staff('/products/' + id, 'PUT', { ...remaining, pricePence: 2000 })).status, 204);
  const replay = await buy(key, 2);
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).totalPence, 2468);
  const last = await Promise.all([buy(randomUUID(), 1), buy(randomUUID(), 1)]);
  assert.deepEqual(last.map(response => response.status).sort(), [201, 409]);
  const winner = await last.find(response => response.status === 201).json();
  assert.equal(winner.totalPence, 2000);
  assert.equal((await getProduct()).stock, 0);

  const orders = await (await staff('/orders')).json();
  assert.equal(orders.filter(order => order.items.some(item => item.productId === id)).length, 2);
  const path = '/orders/' + first.id + '/status';
  assert.equal((await staff(path, 'PUT', { status: 'Shipped' })).status, 409);
  assert.equal((await staff(path, 'PUT', { status: 'Processing' })).status, 204);
  assert.equal((await staff(path, 'PUT', { status: 'Shipped' })).status, 204);
  const current = await getProduct();
  assert.equal((await staff('/products/' + id, 'PUT', { ...current, active: false })).status, 204);
  assert.equal((await (await request('/products')).json()).some(item => item.id === id), false);
});
