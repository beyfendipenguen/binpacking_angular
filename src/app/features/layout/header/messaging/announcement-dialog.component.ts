import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { TranslateModule } from '@ngx-translate/core';
import { AnnouncementContent } from '@features/interfaces/messaging.interface';

/**
 * Django admin'de yazılan zengin metinli duyuru.
 *
 * İçerik [innerHTML] ile basılır: Angular script, olay ve style niteliklerini
 * temizler. Bu yüzden editör renk/hizalamayı `ql-*` sınıflarıyla kaydeder;
 * karşılıkları announcement-dialog.component.scss içindedir.
 */
@Component({
  selector: 'app-announcement-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, MatDialogModule, MatButtonModule, TranslateModule],
  template: `
    <h2 mat-dialog-title>{{ announcement.title }}</h2>
    <mat-dialog-content>
      @if (announcement.published_at) {
      <p class="date">{{ announcement.published_at | date: 'dd.MM.yyyy' }}</p>
      }
      <div class="rich" [innerHTML]="announcement.html"></div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-flat-button color="primary" mat-dialog-close cdkFocusInitial>
        {{ (announcement.is_read ? 'COMMON.CLOSE' : 'MESSAGING.ANNOUNCEMENT_OK') | translate }}
      </button>
    </mat-dialog-actions>
  `,
  styleUrl: './announcement-dialog.component.scss',
})
export class AnnouncementDialogComponent {
  readonly announcement: AnnouncementContent = inject(MAT_DIALOG_DATA);
}
