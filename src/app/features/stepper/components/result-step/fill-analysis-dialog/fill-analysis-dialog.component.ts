// features/stepper/components/result-step/fill-analysis-dialog/fill-analysis-dialog.component.ts
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslateModule } from '@ngx-translate/core';

import { OrderFillAnalysis } from '@features/interfaces/order-fill-analysis.interface';
import { FillAnalysisPanelComponent } from '../fill-analysis-panel/fill-analysis-panel.component';

export interface FillAnalysisDialogData {
  orderId: string;
  /** Verilirse yeniden istek atmadan bunu gösterir (otomatik açılışta). */
  analysis?: OrderFillAnalysis | null;
  needsRevision: () => boolean;
  reloadOrder: (revised: boolean) => Promise<void>;
}

@Component({
  selector: 'app-fill-analysis-dialog',
  standalone: true,
  imports: [MatDialogModule, MatButtonModule, MatIconModule, TranslateModule, FillAnalysisPanelComponent],
  templateUrl: './fill-analysis-dialog.component.html',
  styleUrl: './fill-analysis-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FillAnalysisDialogComponent {
  readonly data: FillAnalysisDialogData = inject(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(MatDialogRef<FillAnalysisDialogComponent>);
  readonly busy = signal(false);

  /** İşlem yarıdayken pencere kapanıp ekran eski siparişle kalmasın. */
  onBusy(busy: boolean): void {
    this.busy.set(busy);
    this.dialogRef.disableClose = busy;
  }

  close(): void {
    this.dialogRef.close();
  }
}
