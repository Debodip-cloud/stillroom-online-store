using System.Data;
using Npgsql;

record Product(int Id, string Name, string Description, string Category, int PricePence, int Stock,
    int Photo, bool Active, int Version);
record OrderItem(int ProductId, string Name, int UnitPricePence, int Quantity);
record Order(int Id, string Status, DateTimeOffset CreatedAt, IReadOnlyList<OrderItem> Items)
{
    public long TotalPence => Items.Sum(item => (long)item.UnitPricePence * item.Quantity);
}
record CheckoutResult(Order? Order = null, bool Replayed = false, string? Error = null);
enum UpdateResult { Saved, Missing, Conflict }

sealed class Store(NpgsqlDataSource database)
{
    private const string ProductColumns = "id, name, description, category, price_pence, stock, photo, active, version";
    private const string OrderQuery = """
        SELECT o.id, o.status, o.created_at, i.product_id, i.product_name, i.unit_price_pence, i.quantity
        FROM orders o JOIN order_items i ON i.order_id = o.id
        """;

    public async Task InitializeAsync(CancellationToken ct)
    {
        var sql = await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "schema.sql"), ct);
        await using var connection = await database.OpenConnectionAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(ct);
        await using var command = new NpgsqlCommand("SELECT pg_advisory_xact_lock(417515);\n" + sql, connection, transaction);
        await command.ExecuteNonQueryAsync(ct);
        await transaction.CommitAsync(ct);
    }

    public async Task<IReadOnlyList<Product>> ProductsAsync(bool onlyActive, CancellationToken ct)
    {
        await using var command = database.CreateCommand(
            $"SELECT {ProductColumns} FROM products WHERE (NOT @onlyActive OR active) ORDER BY id");
        command.Parameters.AddWithValue("onlyActive", onlyActive);
        return await ReadProductsAsync(command, ct);
    }

    public async Task<CheckoutResult> CheckoutAsync(Guid key, CartItem[] items, CancellationToken ct)
    {
        var signature = string.Join(",", items.Select(item => $"{item.ProductId}:{item.Quantity}"));
        await using var connection = await database.OpenConnectionAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        // Serialize requests for the same cart key before checking for an existing order.
        await using var acquire = new NpgsqlCommand(
            "SELECT pg_advisory_xact_lock(hashtextextended(CAST(@key AS text), 0))", connection, transaction);
        acquire.Parameters.AddWithValue("key", key);
        await acquire.ExecuteNonQueryAsync(ct);

        await using var existing = new NpgsqlCommand(
            "SELECT id, cart_signature FROM orders WHERE checkout_key = @key", connection, transaction);
        existing.Parameters.AddWithValue("key", key);
        int? existingId = null;
        await using (var reader = await existing.ExecuteReaderAsync(ct))
        {
            if (await reader.ReadAsync(ct))
            {
                if (reader.GetString(1) != signature)
                    return new(Error: "This checkout reference is already used for a different cart.");
                existingId = reader.GetInt32(0);
            }
        }
        if (existingId is int orderId)
        {
            await using var orderCommand = new NpgsqlCommand(
                OrderQuery + " WHERE o.id = @id ORDER BY i.product_id", connection, transaction);
            orderCommand.Parameters.AddWithValue("id", orderId);
            var prior = (await ReadOrdersAsync(orderCommand, ct)).Single();
            await transaction.CommitAsync(ct);
            return new(prior, Replayed: true);
        }

        // Lock product rows in ID order so checkout and staff edits see consistent stock and prices.
        await using var locked = new NpgsqlCommand(
            $"SELECT {ProductColumns} FROM products WHERE id = ANY(@ids) ORDER BY id FOR UPDATE",
            connection, transaction);
        locked.Parameters.AddWithValue("ids", items.Select(item => item.ProductId).ToArray());
        var products = (await ReadProductsAsync(locked, ct)).ToDictionary(product => product.Id);
        var purchased = new List<OrderItem>(items.Length);
        foreach (var item in items)
        {
            if (!products.TryGetValue(item.ProductId, out var product) || !product.Active)
                return new(Error: "A product in your cart is no longer available. Update your cart and try again.");
            if (product.Stock < item.Quantity)
                return new(Error: $"Only {product.Stock} of {product.Name} are available. Update your cart and try again.");
            purchased.Add(new(product.Id, product.Name, product.PricePence, item.Quantity));
        }

        await using var create = new NpgsqlCommand("""
            INSERT INTO orders (checkout_key, cart_signature) VALUES (@key, @signature)
            RETURNING id, created_at
            """, connection, transaction);
        create.Parameters.AddWithValue("key", key);
        create.Parameters.AddWithValue("signature", signature);
        Order order;
        await using (var reader = await create.ExecuteReaderAsync(ct))
        {
            await reader.ReadAsync(ct);
            order = new(reader.GetInt32(0), "Placed", reader.GetFieldValue<DateTimeOffset>(1), purchased);
        }
        foreach (var item in purchased)
        {
            await using var save = new NpgsqlCommand("""
                INSERT INTO order_items (order_id, product_id, product_name, unit_price_pence, quantity)
                VALUES (@order, @product, @name, @price, @quantity);
                UPDATE products SET stock = stock - @quantity, version = version + 1 WHERE id = @product;
                """, connection, transaction);
            save.Parameters.AddWithValue("order", order.Id);
            save.Parameters.AddWithValue("product", item.ProductId);
            save.Parameters.AddWithValue("name", item.Name);
            save.Parameters.AddWithValue("price", item.UnitPricePence);
            save.Parameters.AddWithValue("quantity", item.Quantity);
            await save.ExecuteNonQueryAsync(ct);
        }
        await transaction.CommitAsync(ct);
        return new(order);
    }

    public async Task<IReadOnlyList<Order>> OrdersAsync(CancellationToken ct)
    {
        await using var command = database.CreateCommand(OrderQuery + " ORDER BY o.id DESC, i.product_id");
        return await ReadOrdersAsync(command, ct);
    }

    public async Task<UpdateResult> AdvanceAsync(int id, string status, CancellationToken ct)
    {
        await using var command = database.CreateCommand("""
            WITH changed AS (
                UPDATE orders SET status = @status
                WHERE id = @id AND status = @expected
                RETURNING id
            )
            SELECT CASE WHEN EXISTS (SELECT 1 FROM changed) THEN 0
                        WHEN EXISTS (SELECT 1 FROM orders WHERE id = @id) THEN 2 ELSE 1 END
            """);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("status", status);
        command.Parameters.AddWithValue("expected", status == "Processing" ? "Placed" : "Processing");
        return (UpdateResult)(int)(await command.ExecuteScalarAsync(ct))!;
    }

    public async Task<int> AddProductAsync(ProductInput input, CancellationToken ct)
    {
        await using var command = database.CreateCommand("""
            INSERT INTO products (name, description, category, price_pence, stock, photo, active)
            VALUES (@name, @description, @category, @price, @stock, @photo, @active)
            RETURNING id
            """);
        ProductParameters(command, input);
        return (int)(await command.ExecuteScalarAsync(ct))!;
    }

    public async Task<UpdateResult> EditProductAsync(int id, ProductInput input, CancellationToken ct)
    {
        await using var command = database.CreateCommand("""
            WITH changed AS (
                UPDATE products SET name = @name, description = @description, category = @category,
                    price_pence = @price, stock = @stock, photo = @photo, active = @active, version = version + 1
                WHERE id = @id AND version = @version
                RETURNING id
            )
            SELECT CASE WHEN EXISTS (SELECT 1 FROM changed) THEN 0
                        WHEN EXISTS (SELECT 1 FROM products WHERE id = @id) THEN 2 ELSE 1 END
            """);
        ProductParameters(command, input);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("version", input.Version);
        return (UpdateResult)(int)(await command.ExecuteScalarAsync(ct))!;
    }

    private static void ProductParameters(NpgsqlCommand command, ProductInput input)
    {
        command.Parameters.AddWithValue("name", input.Name!);
        command.Parameters.AddWithValue("description", input.Description!);
        command.Parameters.AddWithValue("category", input.Category!);
        command.Parameters.AddWithValue("price", input.PricePence);
        command.Parameters.AddWithValue("stock", input.Stock);
        command.Parameters.AddWithValue("photo", input.Photo);
        command.Parameters.AddWithValue("active", input.Active);
    }

    private static async Task<IReadOnlyList<Product>> ReadProductsAsync(NpgsqlCommand command, CancellationToken ct)
    {
        await using var reader = await command.ExecuteReaderAsync(ct);
        var result = new List<Product>();
        while (await reader.ReadAsync(ct))
            result.Add(new(reader.GetInt32(0), reader.GetString(1), reader.GetString(2), reader.GetString(3),
                reader.GetInt32(4), reader.GetInt32(5), reader.GetInt32(6), reader.GetBoolean(7), reader.GetInt32(8)));
        return result;
    }

    private static async Task<IReadOnlyList<Order>> ReadOrdersAsync(NpgsqlCommand command, CancellationToken ct)
    {
        await using var reader = await command.ExecuteReaderAsync(ct);
        var orders = new List<Order>();
        List<OrderItem> items = [];
        while (await reader.ReadAsync(ct))
        {
            var id = reader.GetInt32(0);
            if (orders.Count == 0 || orders[^1].Id != id)
            {
                items = [];
                orders.Add(new(id, reader.GetString(1), reader.GetFieldValue<DateTimeOffset>(2), items));
            }
            items.Add(new(reader.GetInt32(3), reader.GetString(4), reader.GetInt32(5), reader.GetInt32(6)));
        }
        return orders;
    }
}
