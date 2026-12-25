import { invalid, notFound } from './errors.ts';
import { isCountry, type Country } from './tax.ts';

export type Customer = {
  id: string;
  name: string;
  email: string;
  country: Country;
  /** Companies with a tax number pay no tax when we send to another country. */
  taxNumber: string | null;
};

export class Customers {
  readonly #customers = new Map<string, Customer>();
  #next = 1;

  add(input: { name: string; email: string; country: string; taxNumber?: string }): Customer {
    const name = input.name.trim();
    const email = input.email.trim().toLowerCase();
    if (name === '') throw invalid('A customer needs a name');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw invalid(`"${input.email}" is not an email address`);
    if (!isCountry(input.country)) throw invalid(`We do not send to ${input.country}`);
    if (this.byEmail(email)) throw invalid(`${email} is taken`);
    const customer: Customer = { id: `C${this.#next++}`, name, email, country: input.country, taxNumber: input.taxNumber?.trim() || null };
    this.#customers.set(customer.id, customer);
    return customer;
  }

  get(id: string): Customer {
    const customer = this.#customers.get(id);
    if (!customer) throw notFound('customer', id);
    return customer;
  }

  byEmail(email: string): Customer | null {
    return [...this.#customers.values()].find((customer) => customer.email === email.trim().toLowerCase()) ?? null;
  }

  list(): Customer[] {
    return [...this.#customers.values()];
  }

  dump(): Customer[] {
    return this.list();
  }

  load(customers: Customer[]): void {
    this.#customers.clear();
    for (const customer of customers) this.#customers.set(customer.id, customer);
    this.#next = Math.max(0, ...customers.map(({ id }) => Number(id.slice(1)))) + 1;
  }
}
