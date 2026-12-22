import {ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, inject, Input, OnInit} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {MatButtonModule} from '@angular/material/button';
import {MatDialog} from '@angular/material/dialog';
import {MatIconModule} from '@angular/material/icon';
import {MatTooltipModule} from '@angular/material/tooltip';
import {Router} from '@angular/router';
import {catchError, EMPTY} from 'rxjs';
import {ContactService} from '../services/contact.service';
import {Guardian} from '../models/guardian.model';
import {GuardianDialog, GuardianDialogData, GuardianDialogMode} from '../guardian-dialog/guardian-dialog';
import {PhonePipe} from '../pipes/phone.pipe';
import {shareLines} from '../utils/billing-share';
import {contactDisplayName} from '../utils/contact-name';
import {monthKeyOf} from '../utils/month-key';

/**
 * The other parents and guardians of a family, on the main parent's page
 * (admins only: the page shows it, the service enforces it). Each one is a
 * contact of their own; this block manages the link and what they pay of the
 * family's bill.
 */
@Component({
  selector: 'app-contact-guardians',
  imports: [MatButtonModule, MatIconModule, MatTooltipModule, PhonePipe],
  templateUrl: './contact-guardians.html',
  styleUrl: './contact-guardians.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContactGuardians implements OnInit {
  @Input({required: true}) contactId!: string;

  private contactService: ContactService = inject(ContactService);
  private dialog: MatDialog = inject(MatDialog);
  private router: Router = inject(Router);
  private cdr: ChangeDetectorRef = inject(ChangeDetectorRef);
  private destroyRef: DestroyRef = inject(DestroyRef);

  /** Null until loaded. */
  protected guardians: Guardian[] | null = null;
  protected failed: boolean = false;
  protected readonly nameOf = contactDisplayName;

  /** What someone pays of the family's bill this month, then anything planned. */
  protected shareLines(guardian: Guardian): string[] {
    return shareLines(guardian.billing_shares, monthKeyOf(new Date()));
  }

  ngOnInit(): void {
    this.load();
  }

  private load(): void {
    this.contactService.getGuardians(this.contactId).pipe(
      catchError(error => {
        console.log(error);
        this.failed = true;
        this.cdr.markForCheck();
        return EMPTY;
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(guardians => {
      this.guardians = guardians;
      this.failed = false;
      this.cdr.markForCheck();
    });
  }

  protected openContact(guardian: Guardian): void {
    void this.router.navigate(['/contacts', guardian.id]);
  }

  protected openDialog(mode: GuardianDialogMode, guardian?: Guardian): void {
    const data: GuardianDialogData = {mode, familyId: this.contactId, ...(guardian ? {guardian} : {})};
    this.dialog.open(GuardianDialog, {data, width: '480px'}).afterClosed().subscribe((changed: boolean) => {
      if (changed) {
        this.load();
      }
    });
  }
}
