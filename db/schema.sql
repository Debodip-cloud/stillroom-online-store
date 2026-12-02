CREATE TABLE IF NOT EXISTS products (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL,
    description text NOT NULL,
    category text NOT NULL CHECK (category IN ('Surfaces','Accessories','Lighting')),
    price_pence integer NOT NULL CHECK (price_pence BETWEEN 1 AND 1000000),
    stock integer NOT NULL CHECK (stock BETWEEN 0 AND 10000),
    photo integer NOT NULL CHECK (photo BETWEEN 0 AND 5),
    active boolean NOT NULL DEFAULT true,
    version integer NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS orders (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    checkout_key uuid NOT NULL UNIQUE,
    cart_signature text NOT NULL,
    status text NOT NULL DEFAULT 'Placed' CHECK (status IN ('Placed','Processing','Shipped')),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS order_items (
    order_id integer NOT NULL REFERENCES orders(id),
    product_id integer NOT NULL REFERENCES products(id),
    product_name text NOT NULL,
    unit_price_pence integer NOT NULL CHECK (unit_price_pence > 0),
    quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
    PRIMARY KEY (order_id, product_id)
);

INSERT INTO products (name, description, category, price_pence, stock, photo)
SELECT *
FROM (VALUES
    ('Field Desk Mat', 'A soft woven surface with a non-slip base and stitched edges.', 'Surfaces', 2400, 18, 0),
    ('Rise Laptop Stand', 'A powder-coated aluminium stand with room underneath for your keyboard.', 'Accessories', 4800, 10, 1),
    ('Type Mechanical Keyboard', 'A compact keyboard with tactile switches and warm white keycaps.', 'Accessories', 8400, 8, 2),
    ('Fold Cable Pouch', 'A fabric organiser with pockets for chargers, cables and adapters.', 'Accessories', 1800, 16, 3),
    ('Glide Wireless Mouse', 'A quiet wireless mouse with a sculpted grip and matte finish.', 'Accessories', 3600, 12, 4),
    ('Arc Desk Lamp', 'A compact adjustable lamp with a warm light for evening work.', 'Lighting', 6400, 9, 5)
) AS samples(name, description, category, price_pence, stock, photo)
WHERE NOT EXISTS (SELECT 1 FROM products);
