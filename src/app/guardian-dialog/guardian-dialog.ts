import {ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, inject, OnInit} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {HttpErrorResponse} from '@angular/common/http';
import {FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatButtonModule} from '@angular/material/button';
import {MatButtonToggleModule} from '@angular/material/button-toggle';
import {MatCheckboxModule} from '@angular/material/checkbox';
import {MAT_DIALOG_DATA, MatDialogModule, MatDialogRef} from '@angular/material/dialog';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatProgressSpinnerModule} from '@angular/material/progress-spinner';
import {MatSelectModule} from '@angular/material/select';
import {catchError, EMPTY, Observable} from 'rxjs';
import {ContactService} from '../services/contact.service';
import {AddGuardianRequest, BillingShare, Guardian} from '../models/guardian.model';
import {Contact} from '../models/contact.model';
import {Service} from '../enums/service.enum';
import {PhoneFormatDirective} from '../directives/phone-format.directive';
import {FilterSelect, FilterSelectOption} from '../filter-select/filter-select';
import {monthName, shareInForce, shareLines} from '../utils/billing-share';
import {contactDisplayName} from '../utils/contact-name';
import {messageOf} from '../utils/http-error';
import {monthKeyOf, upcomingMonthKeys} from '../utils/month-key';
import {optionalEmailValidator} from '../utils/optional-email';
import {phoneValidator} from '../utils/phone.util';

export type GuardianDialogMode = 'add' | 'edit' | 'remove' | 'share';

export interface GuardianDialogData {
  mode: GuardianDialogMode;
  /** The main parent's contact id. */
  familyId: string;
  /** Who is edited or removed. */
  guardian?: Guardian;
}

const EMAIL_TAKEN = 'A contact with this email already exists.';

/**
 * Adds someone to a family (a new person, or a contact already in the Hub),
 * changes how they relate to it and whether they get its session notes, sets
 * what they pay of its bill, or unlinks them. Makes the call itself and closes with true when something changed.
 */
@Component({
  selector: 'app-guardian-dialog',
  imports: [
    FormsModule,
    ReactiveFormsModule,
    MatDialogModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    PhoneFormatDirective,
    FilterSelect,
  ],
  templateUrl: './guardian-dialog.html',
  styleUrl: './guardian-dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GuardianDialog implements OnInit {
  protected data: GuardianDialogData = inject(MAT_DIALOG_DATA);
  private dialogRef: MatDialogRef<GuardianDialog> = inject(MatDialogRef);
  private contactService: ContactService = inject(ContactService);
  private formBuilder: FormBuilder = inject(FormBuilder);
  private cdr: ChangeDetectorRef = inject(ChangeDetectorRef);
  private destroyRef: DestroyRef = inject(DestroyRef);

  protected source: 'new' | 'existing' = 'new';
  protected existingOptions: FilterSelectOption[] = [];
  protected working: boolean = false;
  protected error: string = '';
  protected readonly name: string = this.data.guardian ? contactDisplayName(this.data.guardian) : '';

  protected form: FormGroup = this.formBuilder.group({
    contact_id: [null],
    first_name: [''],
    last_name: [''],
    email: ['', optionalEmailValidator],
    phone_number: ['', phoneValidator],
    relationship: [this.data.guardian?.relationship ?? '', Validators.maxLength(40)],
    family_emails: [this.data.guardian?.family_emails === true],
  });
  /** The notes can only reach someone with an email address (added on their own page). */
  protected readonly noEmail: boolean = !!this.data.guardian && !this.data.guardian.email;

  /** The month we are in: a share can start now or later, never in a closed month. */
  private readonly thisMonth: string = monthKeyOf(new Date());
  private readonly current: BillingShare | null = shareInForce(this.data.guardian?.billing_shares, this.thisMonth);
  /** What they pay now, and what is planned, as one line. */
  protected readonly shareNow: string = shareLines(this.data.guardian?.billing_shares, this.thisMonth).join('. ');
  protected readonly monthOptions: {value: string; label: string}[] =
    [this.thisMonth, ...upcomingMonthKeys(new Date(), 11)].map(value => ({value, label: monthName(value)}));

  /** 'none' ends their share from the chosen month. */
  protected shareForm: FormGroup = this.formBuilder.group({
    share_kind: [this.current?.kind ?? 'percent'],
    share_value: [this.current?.value ?? null],
    share_from: [this.thisMonth],
  });

  protected get shareKind(): 'percent' | 'fixed' | 'none' {
    return this.shareForm.controls['share_kind'].value;
  }

  ngOnInit(): void {
    if (this.data.mode !== 'add') {
      return;
    }
    // Only feeds the picker: without it a new person can still be added.
    this.contactService.getContactsSummary().pipe(
      catchError(error => {
        console.log(error);
        return EMPTY;
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(contacts => {
      this.existingOptions = this.linkable(contacts);
      this.cdr.markForCheck();
    });
  }

  /** Who could join: not staff or applicants, not in a family already, not the main parent of one. */
  private linkable(contacts: Contact[]): FilterSelectOption[] {
    const mainParents = new Set(contacts.map(c => c.family_id).filter(id => !!id));
    return contacts
      .filter(c => !!c.id && c.id !== this.data.familyId && !c.family_id && !mainParents.has(c.id)
        && c.service !== Service.HIRING && c.service !== Service.EMPLOYMENT_INQUIRY)
      .map(c => {
        const name = contactDisplayName(c);
        return {value: c.id!, label: c.email && c.email !== name ? `${name} (${c.email})` : name};
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  protected confirm(): void {
    const request$ = this.request();
    if (!request$ || this.working) {
      return;
    }
    this.working = true;
    this.error = '';
    request$.pipe(
      catchError((error: HttpErrorResponse) => {
        console.log(error);
        this.working = false;
        this.error = this.explain(messageOf(error, 'Something went wrong. Please try again.'));
        this.cdr.markForCheck();
        return EMPTY;
      }),
    ).subscribe(() => this.dialogRef.close(true));
  }

  private explain(message: string): string {
    return message === EMAIL_TAKEN && this.source === 'new'
      ? `${message} Choose "Existing contact" to link them instead.`
      : message;
  }

  /** The call to make, or null when something still has to be filled in. */
  private request(): Observable<unknown> | null {
    const {contact_id, ...person} = this.form.value as AddGuardianRequest;
    const relationship = person.relationship ?? '';
    const family_emails = person.family_emails === true;
    const {familyId, guardian, mode} = this.data;
    if (mode === 'remove') {
      return this.contactService.removeGuardian(familyId, guardian!.id);
    }
    if (mode === 'share') {
      const share = this.share();
      return share ? this.contactService.setShare(familyId, guardian!.id, share) : null;
    }
    if (this.form.controls['relationship'].invalid) {
      return null;
    }
    if (mode === 'edit') {
      return this.contactService.updateGuardian(familyId, guardian!.id, {relationship, family_emails});
    }
    if (this.source === 'existing') {
      this.error = contact_id ? '' : 'Pick a contact.';
      return contact_id
        ? this.contactService.addGuardian(familyId, {contact_id, relationship, family_emails})
        : null;
    }
    this.error = person.first_name?.trim() || person.last_name?.trim() ? '' : 'Enter a name.';
    if (this.error || this.form.invalid) {
      this.form.markAllAsTouched();
      return null;
    }
    return this.contactService.addGuardian(familyId, person);
  }

  /** The share to save, or null (with the reason shown) when the amount cannot be used. */
  private share(): BillingShare | null {
    const {share_kind, share_value, share_from} = this.shareForm.value;
    if (share_kind === 'none') {
      this.error = '';
      return {from_month: share_from, kind: this.current?.kind ?? 'percent', value: 0};
    }
    const percent = share_kind === 'percent';
    if (typeof share_value !== 'number' || !(share_value > 0) || (percent && share_value > 100)) {
      this.error = percent ? 'Enter a percentage above 0, up to 100.' : 'Enter a dollar amount above 0.';
    } else if (Number(share_value.toFixed(2)) !== share_value) {
      this.error = 'Use at most two decimal places.';
    } else {
      this.error = '';
      return {from_month: share_from, kind: share_kind, value: share_value};
    }
    return null;
  }

  protected cancel(): void {
    this.dialogRef.close(false);
  }
}
