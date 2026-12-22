import {ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, inject, OnInit} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {HttpErrorResponse} from '@angular/common/http';
import {FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatButtonModule} from '@angular/material/button';
import {MatButtonToggleModule} from '@angular/material/button-toggle';
import {MAT_DIALOG_DATA, MatDialogModule, MatDialogRef} from '@angular/material/dialog';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatProgressSpinnerModule} from '@angular/material/progress-spinner';
import {catchError, EMPTY, Observable} from 'rxjs';
import {ContactService} from '../services/contact.service';
import {AddGuardianRequest, Guardian} from '../models/guardian.model';
import {Contact} from '../models/contact.model';
import {Service} from '../enums/service.enum';
import {PhoneFormatDirective} from '../directives/phone-format.directive';
import {FilterSelect, FilterSelectOption} from '../filter-select/filter-select';
import {contactDisplayName} from '../utils/contact-name';
import {messageOf} from '../utils/http-error';
import {optionalEmailValidator} from '../utils/optional-email';
import {phoneValidator} from '../utils/phone.util';

export type GuardianDialogMode = 'add' | 'edit' | 'remove';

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
 * changes how they relate to it, or unlinks them. Makes the call itself and
 * closes with true when something changed.
 */
@Component({
  selector: 'app-guardian-dialog',
  imports: [
    FormsModule,
    ReactiveFormsModule,
    MatDialogModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressSpinnerModule,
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
  });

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
    const {familyId, guardian, mode} = this.data;
    if (mode === 'remove') {
      return this.contactService.removeGuardian(familyId, guardian!.id);
    }
    if (this.form.controls['relationship'].invalid) {
      return null;
    }
    if (mode === 'edit') {
      return this.contactService.updateGuardian(familyId, guardian!.id, {relationship});
    }
    if (this.source === 'existing') {
      this.error = contact_id ? '' : 'Pick a contact.';
      return contact_id ? this.contactService.addGuardian(familyId, {contact_id, relationship}) : null;
    }
    this.error = person.first_name?.trim() || person.last_name?.trim() ? '' : 'Enter a name.';
    if (this.error || this.form.invalid) {
      this.form.markAllAsTouched();
      return null;
    }
    return this.contactService.addGuardian(familyId, person);
  }

  protected cancel(): void {
    this.dialogRef.close(false);
  }
}
