// features/stepper/components/result-step/fill-analysis-dialog/fill-analysis-dialog.component.ts
import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { firstValueFrom, Observable } from 'rxjs';

import {
  FillSuggestion,
  FillSuggestionKind,
  OrderFillAnalysis,
} from '@features/interfaces/order-fill-analysis.interface';
import { OrderFillAnalysisService } from '@features/services/order-fill-analysis.service';
import { ToastService } from '@core/services/toast.service';
import { getApiErrorMessage } from '@app/core/utils/api-error.util';

export interface FillAnalysisDialogData {
  orderId: string;
  /** Verilirse yeniden istek atmadan bunu gösterir (otomatik açılışta). */
  analysis?: OrderFillAnalysis | null;
  /** Düzenleme modundaki ilk değişiklikte sipariş yeni Rev numarası alır. */
  needsRevision: () => boolean;
  /** Öneri uygulanınca / geri alınınca ekrandaki siparişi yeniler. */
  reloadOrder: (revised: boolean) => Promise<void>;
}

const KIND_ICONS: Record<FillSuggestionKind, string> = {
  relayout: 'autorenew',
  redistribute: 'call_split',
  reduce: 'remove_circle_outline',
  remove: 'delete_outline',
  drop_truck: 'local_shipping',
  fill_truck: 'local_shipping',
  complete: 'layers',
  add: 'add_box',
  swap: 'swap_horiz',
};

@Component({
  selector: 'app-fill-analysis-dialog',
  standalone: true,
  imports: [
    DatePipe,
    DecimalPipe,
    MatDialogModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    TranslateModule,
  ],
  templateUrl: './fill-analysis-dialog.component.html',
  styleUrl: './fill-analysis-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FillAnalysisDialogComponent implements OnInit {
  private readonly data: FillAnalysisDialogData = inject(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(MatDialogRef<FillAnalysisDialogComponent>);
  private readonly analysisService = inject(OrderFillAnalysisService);
  private readonly toastService = inject(ToastService);
  private readonly translate = inject(TranslateService);

  readonly analysis = signal<OrderFillAnalysis | null>(this.data.analysis ?? null);
  readonly result = computed(() => this.analysis()?.result ?? null);
  /** Ekranda dönen işin i18n anahtarı; null = boşta */
  readonly busy = signal<string | null>(null);
  readonly undoInfo = computed(() => this.analysis()?.undo ?? null);
  /** Sonradan değişmiş siparişte geri alma ikinci tıklamayla onaylanır. */
  readonly confirmingUndo = signal(false);

  ngOnInit(): void {
    if (!this.analysis()) {
      this.run('FILL_ANALYSIS.ANALYZING', async () => {
        const latest = await firstValueFrom(this.analysisService.getLatest(this.data.orderId));
        latest ? this.analysis.set(latest) : await this.analyze();
      });
    }
  }

  rerun(): void {
    this.run('FILL_ANALYSIS.ANALYZING', () => this.analyze());
  }

  apply(suggestion: FillSuggestion): void {
    this.applyIds([suggestion.id]);
  }

  applyAll(): void {
    this.applyIds(this.result()!.apply_all);
  }

  private applyIds(ids: string[]): void {
    const revise = this.data.needsRevision();
    this.changeOrder(
      this.analysisService.apply(this.data.orderId, this.analysis()!.id, ids, revise),
      'FILL_ANALYSIS.APPLYING', 'FILL_ANALYSIS.APPLIED', revise);
  }

  undo(): void {
    const undo = this.undoInfo()!;
    if (undo.changed_since && !this.confirmingUndo()) {
      this.confirmingUndo.set(true);
      return;
    }
    this.changeOrder(
      this.analysisService.undo(this.data.orderId, undo.analysis_id, undo.changed_since),
      'FILL_ANALYSIS.UNDOING', 'FILL_ANALYSIS.UNDONE');
  }

  /** Siparişi değiştir → ekranı yenile → yeni hale göre tekrar öner. */
  private changeOrder(request: Observable<unknown>, busyKey: string, doneKey: string, revised = false): void {
    this.run(busyKey, async () => {
      await firstValueFrom(request);
      this.toastService.success(this.translate.instant(doneKey));
      await this.data.reloadOrder(revised);
      this.busy.set('FILL_ANALYSIS.ANALYZING');
      await this.analyze();
    });
  }

  private async analyze(): Promise<void> {
    this.analysis.set(await firstValueFrom(this.analysisService.analyze(this.data.orderId)));
  }

  private async run(busyKey: string, action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(busyKey);
    this.confirmingUndo.set(false);
    // İşlem yarıdayken pencere kapanıp ekran eski siparişle kalmasın
    this.dialogRef.disableClose = true;
    try {
      await action();
    } catch (error: any) {
      if (error?.status === 409) {
        this.toastService.warning(this.translate.instant('FILL_ANALYSIS.ORDER_CHANGED'));
        await this.analyze().catch(() => this.analysis.set(null));
      } else {
        this.toastService.error(getApiErrorMessage(error) || this.translate.instant('GENERIC_TABLE.DATA_LOAD_ERROR'));
      }
    } finally {
      this.busy.set(null);
      this.dialogRef.disableClose = false;
    }
  }

  // ------------------------------------------------------------------ görünüm
  icon(kind: FillSuggestionKind): string {
    return KIND_ICONS[kind];
  }

  isNewProduct(productId: string): boolean {
    return this.result()?.products[productId]?.in_order === false;
  }

  /** "20 × Barkod - Tip · 600×1800×106" */
  productLabel(productId: string): string {
    const p = this.result()?.products[productId];
    if (!p) return '';
    const name = [p.barcode, p.type_name].filter(Boolean).join(' - ') || p.name;
    return `${name} · ${p.width_mm}×${p.depth_mm}×${p.height_mm}`;
  }

  abs(value: number): number {
    return Math.abs(value);
  }

  close(): void {
    this.dialogRef.close();
  }
}
