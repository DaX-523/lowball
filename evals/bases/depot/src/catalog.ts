import { invalid, notFound } from './errors.ts';
import { assertCents, type Cents } from './money.ts';
import { TAX_CLASSES, type TaxClass } from './tax.ts';

export type Product = {
  sku: string;
  name: string;
  /** Without tax, for one piece. */
  price: Cents;
  taxClass: TaxClass;
  grams: number;
  /** Not sold any more, but old orders still show it. */
  retired: boolean;
};
export type NewProduct = Omit<Product, 'retired'>;

const SKU = /^[A-Z]{2,4}-\d{2,5}$/;

export class Catalog {
  readonly #products = new Map<string, Product>();

  add(input: NewProduct): Product {
    if (!SKU.test(input.sku)) throw invalid(`"${input.sku}" is not a SKU. It looks like MUG-01`);
    if (this.#products.has(input.sku)) throw invalid(`${input.sku} exists already`);
    if (input.name.trim() === '') throw invalid('A product needs a name');
    if (assertCents(input.price, 'price') < 0) throw invalid('A price cannot be below zero');
    if (!TAX_CLASSES.includes(input.taxClass)) throw invalid(`There is no tax class ${input.taxClass}`);
    if (!(input.grams > 0)) throw invalid('A product needs a weight');
    const product = { ...input, name: input.name.trim(), retired: false };
    this.#products.set(product.sku, product);
    return product;
  }

  get(sku: string): Product {
    const product = this.#products.get(sku);
    if (!product) throw notFound('product', sku);
    return product;
  }

  /** Orders that exist keep the price they were placed with. */
  setPrice(sku: string, price: Cents): void {
    if (assertCents(price, 'price') < 0) throw invalid('A price cannot be below zero');
    this.#products.set(sku, { ...this.get(sku), price });
  }

  retire(sku: string): void {
    this.#products.set(sku, { ...this.get(sku), retired: true });
  }

  list({ retired = false }: { retired?: boolean } = {}): Product[] {
    return [...this.#products.values()].filter((product) => retired || !product.retired).sort((a, b) => a.sku.localeCompare(b.sku));
  }

  /** Every word has to be in the name or the SKU. */
  search(text: string): Product[] {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return this.list().filter(({ sku, name }) => words.every((word) => `${sku} ${name}`.toLowerCase().includes(word)));
  }

  dump(): Product[] {
    return this.list({ retired: true });
  }

  load(products: Product[]): void {
    this.#products.clear();
    for (const product of products) this.#products.set(product.sku, product);
  }
}
