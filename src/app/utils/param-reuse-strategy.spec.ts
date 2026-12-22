import { ActivatedRouteSnapshot } from '@angular/router';
import { ParamReuseStrategy } from './param-reuse-strategy';

const route = (config: object, id?: string): ActivatedRouteSnapshot =>
  ({ routeConfig: config, params: id ? { id } : {} }) as unknown as ActivatedRouteSnapshot;

describe('ParamReuseStrategy', () => {
  const strategy = new ParamReuseStrategy();
  const contact = { path: 'contacts/:id' };

  it('keeps a page whose address did not change', () => {
    expect(strategy.shouldReuseRoute(route(contact, 'a'), route(contact, 'a'))).toBe(true);
  });

  it('rebuilds the page for another contact', () => {
    expect(strategy.shouldReuseRoute(route(contact, 'a'), route(contact, 'b'))).toBe(false);
  });

  it('never shares a page between different routes', () => {
    expect(strategy.shouldReuseRoute(route(contact), route({ path: 'billing' }))).toBe(false);
  });
});
