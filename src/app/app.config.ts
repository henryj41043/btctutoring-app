import { ApplicationConfig, provideBrowserGlobalErrorListeners, provideZoneChangeDetection } from '@angular/core';
import {provideRouter, RouteReuseStrategy, withComponentInputBinding} from '@angular/router';

import { routes } from './app.routes';
import {provideHttpClient, withInterceptors} from '@angular/common/http';
import { AuthInterceptor } from './interceptors/auth.interceptor';
import { TimeoutInterceptor } from './interceptors/timeout.interceptor';
import { ParamReuseStrategy } from './utils/param-reuse-strategy';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(routes, withComponentInputBinding()),
    { provide: RouteReuseStrategy, useClass: ParamReuseStrategy },
    provideHttpClient(withInterceptors([AuthInterceptor, TimeoutInterceptor])),
  ]
};
