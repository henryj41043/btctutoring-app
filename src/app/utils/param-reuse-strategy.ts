import {Injectable} from '@angular/core';
import {ActivatedRouteSnapshot, BaseRouteReuseStrategy} from '@angular/router';

/**
 * Pages load their data once, when they are created. The router normally
 * keeps the page when only its parameters change, so going from one contact
 * straight to another (a linked parent, or the Back button after it) would
 * still show the first one. A page is rebuilt when its parameters change.
 */
@Injectable()
export class ParamReuseStrategy extends BaseRouteReuseStrategy {
  override shouldReuseRoute(future: ActivatedRouteSnapshot, current: ActivatedRouteSnapshot): boolean {
    return super.shouldReuseRoute(future, current)
      && JSON.stringify(future.params) === JSON.stringify(current.params);
  }
}
