import type { AppFiles } from "./app-harness.js";

export const PRODUCT_TREE_CARD_COUNT = 199;
export const PRODUCT_TREE_BOUNDARIES_PER_CARD = 15;
export const PRODUCT_TREE_SHELL_BOUNDARY_COUNT = 15;
export const PRODUCT_TREE_BOUNDARY_COUNT =
  PRODUCT_TREE_CARD_COUNT * PRODUCT_TREE_BOUNDARIES_PER_CARD +
  PRODUCT_TREE_SHELL_BOUNDARY_COUNT;
export const PRODUCT_TREE_EVENT_TARGET = 137;

const component = (name: string) => `src/components/product-tree/${name}.html`;

const imports = (...names: string[]) =>
  names
    .map((name) => `<!-- import ${name} from "@/components/product-tree/${name}.html" -->`)
    .join("\n");

/**
 * The shell of an inventory app: 15 components, one file each. The page hands
 * the product grid down as children, so the layout, the products page and the
 * grid shell each pass on markup that still reads the page's script.
 */
const SHELL_COMPONENTS: AppFiles = {
  [component("AppShell")]: `${imports("Sidebar")}
<main class="app-shell">
  <x-sidebar></x-sidebar>
  <slot />
</main>`,

  [component("Sidebar")]: `${imports("Nav", "AccountMenu")}
<aside class="sidebar">
  <x-nav></x-nav>
  <x-account-menu></x-account-menu>
</aside>`,

  [component("Nav")]: `<nav aria-label="Inventory navigation">Products and inventory</nav>`,

  [component("AccountMenu")]: `<div class="account-menu">Store account</div>`,

  [component("DashboardLayout")]: `${imports("DashboardHeader")}
<section class="dashboard-layout">
  <x-dashboard-header></x-dashboard-header>
  <slot />
</section>`,

  [component("DashboardHeader")]: `<header class="dashboard-header">
  <div class="product-breadcrumb">Dashboard / Products</div>
</header>`,

  [component("ProductsPage")]: `${imports(
    "ProductFilters",
    "Pagination",
    "CreateDialog",
    "DeleteDialog",
    "CatalogueDialog",
  )}
<section class="products-page">
  <x-product-filters></x-product-filters>
  <slot />
  <x-pagination count="{pp.props.count}"></x-pagination>
  <x-create-dialog></x-create-dialog>
  <x-delete-dialog></x-delete-dialog>
  <x-catalogue-dialog></x-catalogue-dialog>
</section>`,

  [component("ProductFilters")]: `${imports("ProductSearch", "ProductToolbar")}
<section class="product-filters">
  <x-product-search></x-product-search>
  <x-product-toolbar></x-product-toolbar>
</section>`,

  [component("ProductSearch")]: `<label>Search <input type="search" value="" /></label>`,

  [component("ProductToolbar")]: `<div class="product-toolbar">In stock · Suggested · Expiring</div>`,

  [component("GridShell")]: `<section class="product-grid"><slot /></section>`,

  [component("Pagination")]: `<div class="pagination">{pp.props.count} products loaded</div>`,

  [component("CreateDialog")]: `<div class="dialog">Create product form</div>`,

  [component("DeleteDialog")]: `<div class="dialog">Delete product confirmation</div>`,

  [component("CatalogueDialog")]: `<div class="dialog">Categories, brands, locations and units</div>`,
};

/**
 * One product card: 15 components. Props flow down (card → info → title and
 * category, card → metrics → cost, stock, location and price); the stock leaf
 * keeps its own state, and the actions component writes its toggle button as
 * the children of the action surface.
 */
const CARD_COMPONENTS: AppFiles = {
  [component("ProductCard")]: `${imports(
    "ProductMedia",
    "ProductInfo",
    "ProductMetrics",
    "ProductActions",
  )}
<article class="product-card" data-product-index="{productIndex}">
  <x-product-media product-index="{productIndex}"></x-product-media>
  <x-product-info
    product-index="{productIndex}"
    description="{description}"
    category="{category}"
  ></x-product-info>
  <x-product-metrics
    product-index="{productIndex}"
    cost="{cost}"
    stock="{stock}"
    location="{location}"
    price="{price}"
  ></x-product-metrics>
  <x-product-actions product-index="{productIndex}"></x-product-actions>
  <script>
    const productIndex = Number(pp.props.productIndex);
    const description = pp.props.description;
    const category = pp.props.category;
    const cost = Number(pp.props.cost);
    const stock = Number(pp.props.stock);
    const location = pp.props.location;
    const price = Number(pp.props.price);
  </script>
</article>`,

  [component("ProductMedia")]: `${imports("ProductImage", "ProductStatus")}
<section class="product-media">
  <x-product-image product-index="{pp.props.productIndex}"></x-product-image>
  <x-product-status></x-product-status>
</section>`,

  [component("ProductImage")]: `<div class="product-image">Image {pp.props.productIndex}</div>`,

  [component("ProductStatus")]: `<span class="product-status">Active</span>`,

  [component("ProductInfo")]: `${imports("ProductTitle", "ProductCategory")}
<section class="product-info">
  <x-product-title
    product-index="{pp.props.productIndex}"
    description="{pp.props.description}"
  ></x-product-title>
  <x-product-category category="{pp.props.category}"></x-product-category>
</section>`,

  [component("ProductTitle")]: `<h3 class="product-title" data-product-index="{pp.props.productIndex}">{pp.props.description}</h3>`,

  [component("ProductCategory")]: `<p class="product-category">{pp.props.category}</p>`,

  [component("ProductMetrics")]: `${imports(
    "ProductCost",
    "ProductStock",
    "ProductLocation",
    "ProductPrice",
  )}
<dl class="product-metrics">
  <x-product-cost cost="{pp.props.cost}"></x-product-cost>
  <x-product-stock
    product-index="{pp.props.productIndex}"
    stock="{pp.props.stock}"
  ></x-product-stock>
  <x-product-location location="{pp.props.location}"></x-product-location>
  <x-product-price price="{pp.props.price}"></x-product-price>
</dl>`,

  [component("ProductCost")]: `<div class="product-cost">Cost {pp.props.cost}</div>`,

  [component("ProductStock")]: `<div class="product-stock">
  <button
    class="stock-control"
    data-product-index="{productIndex}"
    onclick="setStock(stock + 1)"
  >Stock {stock}</button>
  <script>
    const productIndex = Number(pp.props.productIndex);
    const [stock, setStock] = pp.state(Number(pp.props.stock));
    // Only the first product counts its unmount.
    pp.effect(
      () =>
        productIndex === 0
          ? () => {
              globalThis.__productTreeCleanup =
                (globalThis.__productTreeCleanup || 0) + 1;
            }
          : undefined,
      [],
    );
  </script>
</div>`,

  [component("ProductLocation")]: `<div class="product-location">Location {pp.props.location}</div>`,

  [component("ProductPrice")]: `<div class="product-price">Price {pp.props.price}</div>`,

  [component("ProductActions")]: `${imports("ProductActionSurface", "ProductMenu")}
<footer class="product-actions">
  <x-product-action-surface>
    <button
      class="action-toggle"
      data-product-index="{productIndex}"
      onclick="setMenuOpen(!menuOpen)"
    >{actionLabel}: {menuOpen ? "open" : "closed"}</button>
  </x-product-action-surface>
  <x-product-menu product-index="{productIndex}"></x-product-menu>
  <script>
    const productIndex = Number(pp.props.productIndex);
    const actionLabel = "Actions " + productIndex;
    const [menuOpen, setMenuOpen] = pp.state(false);
  </script>
</footer>`,

  [component("ProductActionSurface")]: `<div class="product-action-surface"><slot /></div>`,

  [component("ProductMenu")]: `<div class="product-menu">Edit or delete {pp.props.productIndex}</div>`,
};

const PAGE = `${imports(
  "AppShell",
  "DashboardLayout",
  "ProductsPage",
  "GridShell",
  "ProductCard",
)}
<div class="product-tree">
  <x-app-shell>
    <x-dashboard-layout>
      <x-products-page count="{products.length}">
        <x-grid-shell>
          <template pp-for="product in products">
            <x-product-card
              key="{product.index}"
              product-index="{product.index}"
              description="{product.description}"
              category="{product.category}"
              cost="{product.cost}"
              stock="{product.stock}"
              location="{product.location}"
              price="{product.price}"
            ></x-product-card>
          </template>
        </x-grid-shell>
      </x-products-page>
    </x-dashboard-layout>
  </x-app-shell>
  <script>
    const products = Array.from({ length: ${PRODUCT_TREE_CARD_COUNT} }, (_, index) => ({
      index,
      description: "Product " + index,
      category: index % 3 === 0 ? "Abarrotes" : index % 3 === 1 ? "Ropa" : "Hogar",
      cost: 10 + (index % 17),
      stock: 20 + index,
      location: index % 2 === 0 ? "Venta" : "Bodega",
      price: 18 + (index % 23),
    }));
  </script>
</div>`;

/**
 * The files of an inventory app of exactly PRODUCT_TREE_BOUNDARY_COUNT
 * component instances below its page: 15 shell components mounted once each,
 * and 15 per product card for PRODUCT_TREE_CARD_COUNT cards the page renders
 * in a keyed loop. Mount with `app.mount(createProductTreeFiles())`.
 */
export function createProductTreeFiles(): AppFiles {
  const shellCount = Object.keys(SHELL_COMPONENTS).length;
  const perCardCount = Object.keys(CARD_COMPONENTS).length;
  if (
    shellCount !== PRODUCT_TREE_SHELL_BOUNDARY_COUNT ||
    perCardCount !== PRODUCT_TREE_BOUNDARIES_PER_CARD
  ) {
    throw new Error(
      `Product-tree fixture expected ${PRODUCT_TREE_SHELL_BOUNDARY_COUNT} shell and ${PRODUCT_TREE_BOUNDARIES_PER_CARD} card components, wrote ${shellCount} and ${perCardCount}`,
    );
  }

  return { ...SHELL_COMPONENTS, ...CARD_COMPONENTS, "src/app/index.html": PAGE };
}
