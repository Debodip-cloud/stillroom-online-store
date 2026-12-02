using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Npgsql;

var builder = WebApplication.CreateBuilder(args);
var connection = builder.Configuration.GetConnectionString("Stillroom")
    ?? throw new InvalidOperationException("Set ConnectionStrings__Stillroom.");
var staffCode = builder.Configuration["StaffCode"];
if (string.IsNullOrWhiteSpace(staffCode)) throw new InvalidOperationException("Set StaffCode.");
var codeHash = SHA256.HashData(Encoding.UTF8.GetBytes(staffCode));
builder.Services.AddSingleton(_ => NpgsqlDataSource.Create(connection));
builder.Services.AddSingleton<Store>();
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(options =>
{
    options.Cookie.Name = "stillroom.staff";
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Strict;
    options.Cookie.SecurePolicy = builder.Configuration.GetValue<bool>("SecureCookies")
        ? CookieSecurePolicy.Always : CookieSecurePolicy.SameAsRequest;
    options.ExpireTimeSpan = TimeSpan.FromHours(8);
    options.Events.OnRedirectToLogin = context =>
    {
        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        return Task.CompletedTask;
    };
    options.Events.OnRedirectToAccessDenied = context =>
    {
        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        return Task.CompletedTask;
    };
});
builder.Services.AddAuthorization();
var app = builder.Build();
await app.Services.GetRequiredService<Store>().InitializeAsync(app.Lifetime.ApplicationStopping);
app.UseAuthentication();
app.UseAuthorization();

var api = app.MapGroup("/api").AddEndpointFilter(async (context, next) =>
{
    var request = context.HttpContext.Request;
    if (!HttpMethods.IsGet(request.Method) && request.Headers["X-Stillroom-Request"] != "1")
        return Results.BadRequest(new { message = "Missing request header." });
    return await next(context);
});

api.MapGet("/products", (Store store, CancellationToken ct) => store.ProductsAsync(onlyActive: true, ct));
api.MapPost("/checkout", async (Checkout input, Store store, CancellationToken ct) =>
{
    if (input.Key == Guid.Empty || input.Items is null || input.Items.Length is < 1 or > 50
        || input.Items.Any(item => item is null || item.ProductId < 1 || item.Quantity is < 1 or > 99)
        || input.Items.Select(item => item.ProductId).Distinct().Count() != input.Items.Length)
        return Results.BadRequest(new { message = "Provide a cart with valid products and quantities." });

    var result = await store.CheckoutAsync(input.Key, input.Items.OrderBy(item => item.ProductId).ToArray(), ct);
    return result switch
    {
        CheckoutResult { Order: { } order } => result.Replayed
            ? Results.Ok(order)
            : Results.Json(order, statusCode: StatusCodes.Status201Created),
        _ => Results.Conflict(new { message = result.Error })
    };
});

api.MapPost("/staff/login", async (Login input, HttpContext context) =>
{
    if (input.Code is null || input.Code.Length > 256 || !CryptographicOperations.FixedTimeEquals(
            SHA256.HashData(Encoding.UTF8.GetBytes(input.Code)), codeHash))
        return Results.Unauthorized();
    var identity = new ClaimsIdentity([new(ClaimTypes.Name, "Store staff")],
        CookieAuthenticationDefaults.AuthenticationScheme);
    await context.SignInAsync(new ClaimsPrincipal(identity));
    return Results.NoContent();
});

var staff = api.MapGroup("/staff").RequireAuthorization();
staff.MapGet("/me", () => Results.Ok(new { signedIn = true }));
staff.MapPost("/logout", async (HttpContext context) =>
{
    await context.SignOutAsync();
    return Results.NoContent();
});
staff.MapGet("/orders", (Store store, CancellationToken ct) => store.OrdersAsync(ct));
staff.MapPut("/orders/{id:int}/status", async (int id, StatusChange input, Store store, CancellationToken ct) =>
{
    if (input.Status is not ("Processing" or "Shipped"))
        return Results.BadRequest(new { message = "Choose a valid next status." });
    return await store.AdvanceAsync(id, input.Status, ct) switch
    {
        UpdateResult.Saved => Results.NoContent(),
        UpdateResult.Missing => Results.NotFound(new { message = "Order not found." }),
        _ => Results.Conflict(new { message = "This order changed. Refresh the order list and try again." })
    };
});
staff.MapGet("/products", (Store store, CancellationToken ct) => store.ProductsAsync(onlyActive: false, ct));
staff.MapPost("/products", async (ProductInput input, Store store, CancellationToken ct) =>
{
    if (ValidateProduct(input) is not { } product) return InvalidProduct();
    return Results.Json(await store.AddProductAsync(product, ct), statusCode: StatusCodes.Status201Created);
});
staff.MapPut("/products/{id:int}", async (int id, ProductInput input, Store store, CancellationToken ct) =>
{
    if (ValidateProduct(input) is not { } product || input.Version < 1) return InvalidProduct();
    return await store.EditProductAsync(id, product, ct) switch
    {
        UpdateResult.Saved => Results.NoContent(),
        UpdateResult.Missing => Results.NotFound(new { message = "Product not found." }),
        _ => Results.Conflict(new { message = "Stock or product details changed. Reload before saving." })
    };
});
app.Run();

static ProductInput? ValidateProduct(ProductInput input)
{
    var name = input.Name?.Trim() ?? "";
    var description = input.Description?.Trim() ?? "";
    if (name.Length is < 2 or > 85 || description.Length is < 5 or > 350 ||
        input.Category is not ("Surfaces" or "Accessories" or "Lighting") ||
        input.PricePence is < 1 or > 1000000 || input.Stock is < 0 or > 10000 || input.Photo is < 0 or > 5)
        return null;
    return input with { Name = name, Description = description };
}

static IResult InvalidProduct() => Results.BadRequest(new
{
    message = "Enter a name, description, category, positive price, valid stock quantity and photo."
});

record Login(string? Code);
record CartItem(int ProductId, int Quantity);
record Checkout(Guid Key, CartItem[]? Items);
record StatusChange(string? Status);
record ProductInput(string? Name, string? Description, string? Category, int PricePence, int Stock,
    int Photo, bool Active, int Version);
