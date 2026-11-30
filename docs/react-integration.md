# React + TypeScript integration

Keep your existing routes, components, `CartContext` and localStorage cart. This repository has no frontend to modify. These snippets belong in your existing Vite application.

## Environment and Axios

Copy the setting from `examples/frontend.env.example` to the frontend's `.env.local`:

```dotenv
VITE_API_BASE_URL=http://localhost:3000
```

After deploying the API:

```dotenv
VITE_API_BASE_URL=https://YOUR_NORTHFLANK_DOMAIN
```

Replace that placeholder with the actual public HTTPS API URL. Restart Vite after changing environment files; rebuild/redeploy a hosted frontend. Set the API's `CORS_ORIGINS` to the frontend origin. Vite environment values are public browser configuration.

If Axios is not already installed in the frontend, run `npm install axios` there. A shared client in `src/lib/api.ts` can be:

```ts
import axios from 'axios';

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000'
).replace(/\/+$/, '');

export const api = axios.create({ baseURL: API_BASE_URL });
export const apiUrl = (path: string) => new URL(path, `${API_BASE_URL}/`).href;
export const imageUrl = apiUrl;
```

The seed uses reliable API-relative image paths. Resolve every displayed image against the API host, including product cards, selected-color galleries, banners, categories and description illustrations:

```tsx
<img src={imageUrl(product.image)} alt={product.name} />
{selectedColor?.images.map((src, index) => (
  <img key={src} src={imageUrl(src)}
    alt={`${product.name}, ${selectedColor.name}, view ${index + 1}`} />
))}
```

## Preserve `useAPI<T>(url)`

Your hook can continue returning `{ data, error, loading }`. If it already calls `axios.get(url)`, pass `apiUrl('/products')` as the URL. Alternatively, configure its existing Axios call to use the shared `api` client. The response body needs no unwrapping beyond Axios's `response.data`.

Keep your existing types if they already match. The core detail shape is:

```ts
export interface ProductDetailData {
  id: number;
  name: string;
  price: number;
  image: string;
  categoryId: number;
  isFeatured: boolean;
  isBestSeller: boolean;
  isNew: boolean;
  shortDescription: string;
  colors: { id: string; name: string; hex: string; images: string[] }[];
  sizes: string[];
  variants: { colorId: string; size: string; stock: number }[];
  descriptionSections: {
    title: string;
    paragraphs: string[];
    image?: string;
    imageAlt: string;
  }[];
}
```

Listing and detail examples using your existing hook:

```tsx
const { data: products, error, loading } =
  useAPI<ProductDetailData[]>(apiUrl('/products'));
```

```tsx
const { id } = useParams<{ id: string }>();
const { data: product, error, loading } =
  useAPI<ProductDetailData>(apiUrl(`/products/${id}`));
```

Route parameters are strings, while returned `product.id` stays numeric. Wait until loading finishes and data exists before selecting values:

```ts
const selectedColor = product.colors.find(c => c.id === selectedColorId)
  ?? product.colors[0];
const selectedSize = selectedSizeValue || product.sizes[0];
const selectedVariant = product.variants.find(
  v => v.colorId === selectedColor.id && v.size === selectedSize
);
const canAddToCart = Boolean(selectedVariant && selectedVariant.stock > 0);
```

Keep `selectedColorId` tied to `color.id`. Display `selectedVariant?.stock` and disable purchase controls for sold-out variants. Use `CartContext` to add the numeric product ID, color ID, size and quantity as before. Format VND with `new Intl.NumberFormat('vi-VN', {style:'currency', currency:'VND'}).format(product.price)`.

## Search, filters and pagination

Use encoded query parameters with your hook:

```ts
const params = new URLSearchParams({ q: searchText });
const result = useAPI<ProductDetailData[]>(apiUrl(`/products?${params}`));
```

Or use Axios directly for metadata and more filters:

```ts
const limit = 8;
const response = await api.get<ProductDetailData[]>('/products', {
  params: {
    q: searchText || undefined,
    categoryId: selectedCategoryId || undefined,
    isFeatured: featuredOnly ? true : undefined,
    price_gte: minimumPrice,
    price_lte: maximumPrice,
    _sort: 'price',
    _order: 'asc',
    _page: currentPage,
    _limit: limit,
  },
});
const products = response.data;
const total = Number(response.headers['x-total-count'] ?? 0);
const totalPages = Math.ceil(total / limit);
```

Reset the page to 1 when search or filters change. `X-Total-Count` describes the filtered collection; `Link` provides next/previous navigation. The API exposes both headers through CORS. Your current hook does not return headers, so fetch pagination metadata with Axios as above, or add an optional `headers` return value to the hook while retaining its existing three fields.

## Banners, categories and reviews

```ts
const { data: banners } = await api.get('/banners', {
  params: { isActive: true, _sort: 'order', _order: 'asc' },
});
const { data: categories } = await api.get('/categories');
const { data: reviews } = await api.get('/reviews', {
  params: { productId: product.id },
});
```

These return direct arrays. Resolve banner images with `imageUrl(banner.image)` and use React Router's `Link` with `to={banner.link}`. Banner links use `/products` with a category query parameter.

## Demo orders

Use your current cart items to build snapshots. For one selected product:

```ts
if (!selectedVariant || quantity < 1 || quantity > selectedVariant.stock) {
  throw new Error('Select an available variant and quantity');
}
const item = {
  productId: product.id,
  productName: product.name,
  colorId: selectedColor.id,
  size: selectedSize,
  quantity,
  unitPrice: product.price,
};
const { data: order } = await api.post('/orders', {
  items: [item],
  total: item.quantity * item.unitPrice,
  status: 'pending',
  createdAt: new Date().toISOString(),
});
```

For multiple items, compute total with `items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0)`. Omit the order ID. Disable submission while the request is pending, and clear the existing local cart only after successful creation. Send no customer contact data, payment credentials or tokens. Demo orders do not reserve or decrement stock.

## Admin/demo CRUD

```ts
const { id: _oldId, ...copy } = existingProduct;
const { data: created } = await api.post<ProductDetailData>('/products', {
  ...copy, name: 'Demo sunglasses',
});
const { data: changed } = await api.patch<ProductDetailData>(
  `/products/${created.id}`, { price: 480000 }
);
await api.put(`/products/${created.id}`, {
  ...changed, shortDescription: 'A complete replacement demo product.',
});
await api.delete(`/products/${created.id}`);
```

The same methods work for categories, banners, reviews and orders. PUT needs the complete resource; PATCH is suited to a few changed fields. Refresh local state or refetch after a write. Axios errors expose `error.response?.status` and the API's validation `error.response?.data.details`. Handle 400 validation, 404 missing items and 409 conflicts in the existing UI. These public endpoints provide no admin authentication.

## Migrate from Beeceptor

1. Find hardcoded Beeceptor hosts and manual per-product URLs in your existing frontend.
2. Move the base URL to `VITE_API_BASE_URL` and use the shared Axios client or `apiUrl()` with your existing hook.
3. Replace listing endpoints with `/products`; consume the direct array.
4. Replace hardcoded detail routes with `/products/${id}`; consume the single returned object.
5. Send the search text as `q` using URLSearchParams or Axios `params`.
6. Load homepage content from `/banners` and `/categories`; resolve image paths against the API host.
7. Send checkout demo snapshots to `/orders`. Preserve cart Context and localStorage behavior.
8. Keep existing product IDs numeric. The original ten IDs/prices/flags are preserved; retain compatible existing cart data and validate selected variants. Clear only stale demo entries whose product/color/size no longer exists.
9. Verify locally, then switch the environment URL, configure the deployed frontend origin in API CORS, and rebuild the frontend.

For example, change `axios.get('OLD_BEECEPTOR_ENDPOINT')` to `api.get('/products')`. Do not append a `/products` suffix to `VITE_API_BASE_URL` itself.
