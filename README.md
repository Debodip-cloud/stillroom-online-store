# Stillroom

A full-stack demo store for desk accessories. Customers can browse the catalog, manage a shopping bag, and place a demo order. Staff can manage products and stock, then move orders from **Placed** to **Processing** to **Shipped**.

![Stillroom storefront showing the desktop accessories catalog](./stillroom-preview.png)

## Run in GitHub Codespaces

Open a Codespace with .NET 10, Node.js 24, and Docker Compose. From the folder containing this README, run:

```bash
bash start.sh
```

The script starts PostgreSQL, builds the .NET API, installs the frontend dependencies, and starts React. Leave the terminal running. When Vite is ready, open **Ports → 5190 → Open in Browser**. If port 5190 is absent, add it under **Forward a Port**. Keep the port private for the demo.

For local use on Linux or macOS, open [http://localhost:5190](http://localhost:5190) after running the script. For Windows, use Codespaces or WSL with Docker available. Press **Ctrl+C** to stop the app, or run `docker compose down` to stop the database as well. The database volume keeps the data between runs.

The development ports are 5190 for the storefront, 5091 for the API, and 5434 for PostgreSQL. Use `STILLROOM_WEB_PORT=5192 bash start.sh` if you need another storefront port.

## Try the demo

1. Add a product to the bag, open **Bag**, then choose **Place demo order**. Note its order number.
2. Open **Staff** and sign in with the demo code `stillroom-demo`.
3. Find the order, choose **Start processing**, then **Mark shipped**.
4. Under **Products**, edit a price or hide a product, then check the storefront. Existing orders retain the prices and names captured at checkout.

This is a guest checkout demo. It collects no payment, delivery, or personal details. Staff sign in with a shared demo code. Product management uses six included catalog photos.

## Run the API integration test

With the app running, open a second terminal in the project folder:

```bash
node --test tests/api.test.mjs
```

The test creates a temporary catalog item and leaves its orders in the demo database. It checks that a simultaneous replay creates a single order and applies a single stock change, a reused key with different items is rejected, the recorded prices survive catalog updates, and competing orders cannot oversell the last unit. It also checks staff permissions and order status transitions.

## How checkout works

- The browser generates an idempotency key for each cart revision. It stores the key with the cart in local storage so a retry after a network failure can reuse the same key, including after a reload.
- The API locks on the checkout key within a PostgreSQL transaction. If it finds an existing order for the same cart, it returns that order. A database uniqueness constraint enforces one order per key.
- A new checkout locks the relevant product rows in ID order, checks stock, and records the product name, price in pence, and quantity. Stock changes and the order commit together. The server calculates totals from these recorded values.
- Product edits require the current product version. Checkout increments that version when it reduces stock, so a staff member working from stale inventory cannot overwrite the change.
