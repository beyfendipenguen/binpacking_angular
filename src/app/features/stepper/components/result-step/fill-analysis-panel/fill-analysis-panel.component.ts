import {
  ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, OnInit, output, signal,
} from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { catchError, debounceTime, EMPTY, firstValueFrom, groupBy, map, mergeMap, Observable, Subject, switchMap } from 'rxjs';

import {
  FillAnalysisMetrics,
  FillSelectionRow,
  FillSuggestion,
  FillSuggestionKind,
  OrderFillAnalysis,
} from '@features/interfaces/order-fill-analysis.interface';
import { OrderFillAnalysisService } from '@features/services/order-fill-analysis.service';
import { ToastService } from '@core/services/toast.service';
import { getApiErrorMessage } from '@app/core/utils/api-error.util';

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

/** Bir önerinin satır seçimi (seçim değiştirilmediyse kaydı yoktur: hepsi seçili) */
interface SelectionState {
  /** Satır başına seçili adet; 0 = seçili değil */
  counts: number[];
  /** Seçime göre yeni ölçüler; null = hesaplanıyor */
  after: FillAnalysisMetrics | null;
  error: string | null;
}

const maxCount = (s: FillSuggestion, index: number) => s.changes[index].pallets ?? 1;

/** Doluluk önerileri: göster, uygula, hepsini uygula, geri al. */
@Component({
  selector: 'app-fill-analysis-panel',
  standalone: true,
  imports: [
    DatePipe,
    DecimalPipe,
    MatButtonModule,
    MatCheckboxModule,
    MatIconModule,
    MatProgressSpinnerModule,
    TranslateModule,
  ],
  templateUrl: './fill-analysis-panel.component.html',
  styleUrl: './fill-analysis-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FillAnalysisPanelComponent implements OnInit {
  readonly orderId = input.required<string>();
  /** Verilirse ilk açılışta istek atmadan bunu gösterir. */
  readonly initialAnalysis = input<OrderFillAnalysis | null>(null);
  /** Düzenleme modundaki ilk değişiklikte sipariş yeni Rev numarası alır. */
  readonly needsRevision = input<() => boolean>(() => false);
  /** Öneri uygulanınca / geri alınınca ekrandaki siparişi yeniler. */
  readonly reloadOrder = input.required<(revised: boolean) => Promise<void>>();
  /** true: işlem sürüyor, pencere kapanmamalı */
  readonly busyChange = output<boolean>();

  private readonly analysisService = inject(OrderFillAnalysisService);
  private readonly toastService = inject(ToastService);
  private readonly translate = inject(TranslateService);

  readonly analysis = signal<OrderFillAnalysis | null>(null);
  readonly result = computed(() => this.analysis()?.result ?? null);
  /** Ekranda dönen işin i18n anahtarı; null = boşta */
  readonly busy = signal<string | null>(null);
  readonly undoInfo = computed(() => this.analysis()?.undo ?? null);
  /** Sonradan değişmiş siparişte geri alma ikinci tıklamayla onaylanır. */
  readonly confirmingUndo = signal(false);

  private readonly selections = signal<Record<string, SelectionState>>({});
  private readonly previewRequests = new Subject<FillSuggestion>();
  /** Kapsadığı bir öneride satır çıkarıldıysa "hepsini uygula" yanıltıcı olur */
  readonly canApplyAll = computed(() => {
    const ids = this.result()?.apply_all ?? [];
    return ids.length > 0 && !ids.some(id => this.selections()[id]);
  });

  constructor() {
    // Seçim değiştikçe tır sunucuda yeniden denenir (öneri başına son istek geçerli)
    this.previewRequests.pipe(
      groupBy(s => s.id),
      mergeMap(requests => requests.pipe(debounceTime(350), switchMap(s => this.loadPreview(s)))),
      takeUntilDestroyed(inject(DestroyRef)),
    ).subscribe();
  }

  ngOnInit(): void {
    this.analysis.set(this.initialAnalysis());
    if (!this.analysis()) {
      this.run('FILL_ANALYSIS.ANALYZING', async () => {
        const latest = await firstValueFrom(this.analysisService.getLatest(this.orderId()));
        latest ? this.analysis.set(latest) : await this.analyze();
      });
    }
  }

  rerun(): void {
    this.run('FILL_ANALYSIS.ANALYZING', () => this.analyze());
  }

  apply(suggestion: FillSuggestion): void {
    this.applyIds([suggestion.id], this.selections()[suggestion.id] && this.selectedRows(suggestion));
  }

  applyAll(): void {
    this.applyIds(this.result()!.apply_all);
  }

  private applyIds(ids: string[], selection?: FillSelectionRow[]): void {
    const revise = this.needsRevision()();
    this.changeOrder(
      this.analysisService.apply(this.orderId(), this.analysis()!.id, ids, revise, selection),
      'FILL_ANALYSIS.APPLYING', 'FILL_ANALYSIS.APPLIED', revise);
  }

  undo(): void {
    const undo = this.undoInfo()!;
    if (undo.changed_since && !this.confirmingUndo()) {
      this.confirmingUndo.set(true);
      return;
    }
    this.changeOrder(
      this.analysisService.undo(this.orderId(), undo.analysis_id, undo.changed_since),
      'FILL_ANALYSIS.UNDOING', 'FILL_ANALYSIS.UNDONE');
  }

  /** Siparişi değiştir → ekranı yenile → yeni hale göre tekrar öner. */
  private changeOrder(request: Observable<unknown>, busyKey: string, doneKey: string, revised = false): void {
    this.run(busyKey, async () => {
      await firstValueFrom(request);
      this.toastService.success(this.translate.instant(doneKey));
      await this.reloadOrder()(revised);
      this.busy.set('FILL_ANALYSIS.ANALYZING');
      await this.analyze();
    });
  }

  // ------------------------------------------------------------------ satır seçimi
  count(s: FillSuggestion, index: number): number {
    return this.selections()[s.id]?.counts[index] ?? maxCount(s, index);
  }

  selectedCount(s: FillSuggestion): number {
    return s.changes.filter((_c, i) => this.count(s, i) > 0).length;
  }

  isCustom(s: FillSuggestion): boolean {
    return !!this.selections()[s.id];
  }

  /** Seçime göre sonuç; hesaplanırken null */
  after(s: FillSuggestion): FillAnalysisMetrics | null {
    const custom = this.selections()[s.id];
    return custom ? custom.after : s.after;
  }

  selectionError(s: FillSuggestion): string | null {
    return this.selections()[s.id]?.error ?? null;
  }

  toggleAll(s: FillSuggestion, checked: boolean): void {
    this.select(s, s.changes.map((_c, i) => checked ? maxCount(s, i) : 0));
  }

  toggle(s: FillSuggestion, index: number, checked: boolean): void {
    this.setCount(s, index, checked ? maxCount(s, index) : 0);
  }

  /** Çift paletler (9+9) birlikte artar, azalır */
  setCount(s: FillSuggestion, index: number, count: number): void {
    const sets = count / (s.changes[index].step ?? 1);
    const counts = s.changes.map((_c, i) => this.count(s, i));
    counts[index] = count;
    s.changes[index].linked.forEach(i => counts[i] = sets * (s.changes[i].step ?? 1));
    this.select(s, counts);
  }

  private select(s: FillSuggestion, counts: number[]): void {
    const untouched = counts.every((count, i) => count === maxCount(s, i));
    this.selections.update(({ [s.id]: _old, ...rest }) =>
      untouched ? rest : { ...rest, [s.id]: { counts, after: null, error: null } });
    this.previewRequests.next(s);
  }

  private selectedRows(s: FillSuggestion): FillSelectionRow[] {
    return s.changes.map((_c, index) => ({ index, count: this.count(s, index) })).filter(r => r.count > 0);
  }

  private loadPreview(s: FillSuggestion): Observable<void> {
    const selection = this.selections()[s.id];
    const rows = this.selectedRows(s);
    if (!selection || !rows.length) return EMPTY;

    const finish = (result: Partial<SelectionState>) => {
      // Bu arada seçim yine değiştiyse eski cevabı yazma
      if (this.selections()[s.id] === selection) {
        this.selections.update(all => ({ ...all, [s.id]: { ...selection, ...result } }));
      }
    };
    return this.analysisService.preview(this.orderId(), this.analysis()!.id, s.id, rows).pipe(
      map(after => finish({ after })),
      catchError(error => {
        finish({
          error: this.translate.instant(
            error?.status === 409 ? 'FILL_ANALYSIS.ORDER_CHANGED' : 'FILL_ANALYSIS.SELECTION_DOES_NOT_FIT'),
        });
        return EMPTY;
      }),
    );
  }

  private async analyze(): Promise<void> {
    this.selections.set({});
    this.analysis.set(await firstValueFrom(this.analysisService.analyze(this.orderId())));
  }

  private async run(busyKey: string, action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(busyKey);
    this.confirmingUndo.set(false);
    this.busyChange.emit(true);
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
      this.busyChange.emit(false);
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
}
