import {inject, Injectable} from '@angular/core';
import {environment} from '../../environments/environment';
import {HttpClient, HttpParams} from '@angular/common/http';
import {concat, Observable, of, tap} from 'rxjs';
import {Response} from '../models/response.model';
import {Contact} from '../models/contact.model';
import {FamilyView} from '../models/family-view.model';
import {AvailabilityBlock} from '../models/availability-block.model';

@Injectable({
  providedIn: 'root'
})
export class ContactService {
  private baseUrl: string = environment.btctutoringServiceUrl;
  httpClient: HttpClient = inject(HttpClient);

  getContact(id: string): Observable<Contact[]> {
    let params: HttpParams = new HttpParams().set('id', id);
    return this.httpClient.get<Contact[]>(`${this.baseUrl}/contacts`, { params: params });
  }

  /** The read-only family page for tutors: parent details + the students in their scope. */
  getFamily(id: string): Observable<FamilyView> {
    return this.httpClient.get<FamilyView>(`${this.baseUrl}/family/${encodeURIComponent(id)}`);
  }

  getContacts(): Observable<Contact[]> {
    return this.httpClient.get<Contact[]>(`${this.baseUrl}/contacts`);
  }

  /** Current staff only (service=Hiring, status=Staff) — for tutor dropdowns. */
  getStaff(): Observable<Contact[]> {
    const params: HttpParams = new HttpParams().set('staff', 'true');
    return this.httpClient.get<Contact[]>(`${this.baseUrl}/contacts`, { params });
  }

  // In-memory copy of the last summary response. Repeat visits to the contacts
  // table paint instantly from this while a background refresh runs
  // (stale-while-revalidate); any contact write clears it.
  private summaryCache: Contact[] | null = null;

  /**
   * The lean list projection for the contacts table (?view=summary). Emits the
   * cached copy immediately when one exists, then the fresh server response.
   */
  getContactsSummary(): Observable<Contact[]> {
    const params: HttpParams = new HttpParams().set('view', 'summary');
    const fresh$ = this.httpClient
      .get<Contact[]>(`${this.baseUrl}/contacts`, { params })
      .pipe(tap(contacts => (this.summaryCache = contacts)));
    return this.summaryCache ? concat(of(this.summaryCache), fresh$) : fresh$;
  }

  createContact(contact: Contact): Observable<Response> {
    return this.httpClient
      .post<Response>(`${this.baseUrl}/contacts`, contact)
      .pipe(tap(() => (this.summaryCache = null)));
  }

  updateContact(contact: Contact): Observable<Contact> {
    return this.httpClient
      .put<Contact>(`${this.baseUrl}/contacts`, contact)
      .pipe(tap(() => (this.summaryCache = null)));
  }

  /**
   * A tutor saves their OWN tutoring availability: the service writes that
   * one field of the caller's own record (the full update is an admin's).
   */
  updateOwnAvailability(
    availability: AvailabilityBlock[],
  ): Observable<{id: string; availability: AvailabilityBlock[]}> {
    return this.httpClient.put<{id: string; availability: AvailabilityBlock[]}>(
      `${this.baseUrl}/contacts/availability`, {availability});
  }

  deleteContact(id: string): Observable<Response> {
    return this.httpClient
      .delete<Response>(`${this.baseUrl}/contacts/${id}`)
      .pipe(tap(() => (this.summaryCache = null)));
  }

  adminCreateUser(email: string, group: string, id: string): Observable<any> {
    return this.httpClient.post(`${this.baseUrl}/auth/user`, {
      email: email,
      group: group,
      id: id,
    });
  }

  adminDeleteUser(id: string): Observable<any> {
    return this.httpClient.delete(`${this.baseUrl}/auth/user/${id}`);
  }

  /** Moves an existing Cognito user to a different group (Admins/Tutors). */
  adminUpdateUserGroup(email: string, group: string): Observable<any> {
    return this.httpClient.put(`${this.baseUrl}/auth/user/group`, {email, group});
  }
}
