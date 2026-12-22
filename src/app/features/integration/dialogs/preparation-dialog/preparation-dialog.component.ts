import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { Router } from '@angular/router';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTabsModule } from '@angular/material/tabs';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';

import { FileService } from '@app/core/services/file.service';
import { ToastService } from '@core/services/toast.service';
import { getApiErrorMessage } from '@app/core/utils/api-error.util';
import { Document } from '@features/interfaces/file.interface';
import { PreparationStep, PreparedOrder } from '@features/interfaces/order-preparation.interface';
import { OrderPreparationService } from '@features/services/order-preparation.service';
import { RepositoryService } from '@features/stepper/services/repository.service';
import { FillAnalysisPanelComponent } from '@features/stepper/components/result-step/fill-analysis-panel/fill-analysis-panel.component';

export type PreparationTab = 'pallets' | 'suggestions' | 'files';

export interface PreparationDialogData {
  orderId: string;
  tab?: PreparationTab;
}

const TABS: PreparationTab[] = ['pallets', 'suggestions', 'files'];
const STEPS: PreparationStep[] = ['packages', 'truck', 'suggestions', 'reports'];
/** Doluluk rengi: LOW altı kırmızı, GOOD altı sarı, üstü yeşil */
const LOW_FILL = 50;
const GOOD_FILL = 80;

/**
 * Siparişin tek pencerede özeti: hazırlanırken ilerleme, bitince paletlerin
 * doluluğu, öneriler ve dosyalar. ERP ile çalışan kullanıcı stepper'a
 * girmeden işini buradan bitirebilir.
 */
@Component({
  selector: 'app-preparation-dialog',
  standalone: true,
  imports: [
    DecimalPipe, MatDialogModule, MatButtonModule, MatIconModule, MatProgressSpinnerModule, MatTabsModule,
    TranslateModule, FillAnalysisPanelComponent,
  ],
  templateUrl: './preparation-dialog.component.html',
  styleUrl: './preparation-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PreparationDialogComponent {
  private readonly data: PreparationDialogData = inject(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(MatDialogRef<PreparationDialogComponent>);
  private readonly preparations = inject(OrderPreparationService);
  private readonly repository = inject(RepositoryService);
  private readonly fileService = inject(FileService);
  private readonly toastService = inject(ToastService);
  private readonly translate = inject(TranslateService);
  private readonly router = inject(Router);

  readonly orderId = this.data.orderId;
  readonly steps = STEPS;
  readonly tabIndex = signal(TABS.indexOf(this.data.tab ?? 'pallets'));

  readonly state = computed(() => this.preparations.state(this.orderId));
  readonly active = computed(() => this.preparations.isActive(this.orderId));
  private readonly ready = computed(() => this.state()?.status === 'done');
  readonly stepIndex = computed(() => {
    const state = this.state();
    return state?.status === 'running' && state.step ? STEPS.indexOf(state.step) : -1;
  });

  readonly order = signal<PreparedOrder | null>(null);
  readonly files = signal<Document[]>([]);
  /** Raporlar yeniden üretiliyor: eski dosya açılmasın */
  readonly filesBusy = signal(false);
  /** Öneri hesaplanıyor / uygulanıyor: pencere kapanmasın */
  readonly suggesting = signal(false);
  readonly onlyLow = signal(false);

  private readonly pallets = computed(() => this.order()?.pallets ?? []);
  readonly lowCount = computed(() => this.pallets().filter(p => p.fill_pct < LOW_FILL).length);
  readonly unplacedCount = computed(() => this.pallets().filter(p => p.truck === null).length);
  readonly truckCount = computed(() =>
    new Set(this.pallets().map(p => p.truck).filter(t => t !== null)).size);
  readonly placedWeight = computed(() =>
    this.pallets().filter(p => p.truck !== null).reduce((sum, p) => sum + p.weight_kg, 0));
  readonly visiblePallets = computed(() =>
    this.onlyLow() && this.lowCount() ? this.pallets().filter(p => p.fill_pct < LOW_FILL) : this.pallets());

  constructor() {
    // İş bitince (ya da pencere hazır siparişle açılınca) içerik yüklenir
    effect(() => {
      if (this.ready()) {
        untracked(() => this.loadContent());
      }
    });
  }

  private async loadContent(): Promise<void> {
    try {
      await Promise.all([this.loadPallets(), this.loadFiles()]);
    } catch (error) {
      this.showError(error);
    }
  }

  private async loadPallets(): Promise<void> {
    this.order.set(await firstValueFrom(this.preparations.getPallets(this.orderId)));
  }

  private async loadFiles(): Promise<void> {
    const response: any = await firstValueFrom(
      this.fileService.getAll({ order_id: this.orderId, limit: 30, offset: 0 }));
    // Eski revizyonların dosyaları sipariş ekranında durur; burada sadece güncel olanlar
    const name = this.state()?.order_name ?? '';
    this.files.set((response.results ?? []).filter((f: Document) => f.name?.includes(name)));
  }

  /** Öneri uygulandı / geri alındı: paletler hemen, raporlar arkadan yenilenir. */
  readonly reloadOrder = async (): Promise<void> => {
    this.filesBusy.set(true);
    firstValueFrom(this.repository.createReport(this.orderId, true))
      .then(() => this.loadFiles())
      .catch(error => this.showError(error))
      .finally(() => this.filesBusy.set(false));
    await this.loadPallets();
  };

  onSuggesting(busy: boolean): void {
    this.suggesting.set(busy);
    this.dialogRef.disableClose = busy;
    if (!busy) {
      // Listedeki "öneri / sığmayan" sayıları da güncellensin
      this.preparations.load([this.orderId]).catch(() => undefined);
    }
  }

  async prepare(options: { multiShipment?: boolean; keepPackages?: boolean } = {}): Promise<void> {
    this.order.set(null);
    this.tabIndex.set(0);
    try {
      await this.preparations.start(this.orderId, options);
    } catch (error) {
      this.showError(error);
      this.loadContent();
    }
  }

  openFile(file: Document): void {
    window.open(file.file as string, '_blank');
  }

  fileIcon(file: Document): string {
    return (file.type ?? '').includes('pdf') ? 'picture_as_pdf' : 'table_chart';
  }

  fillLevel(percent: number): 'low' | 'medium' | 'good' {
    return percent < LOW_FILL ? 'low' : percent < GOOD_FILL ? 'medium' : 'good';
  }

  goToOrder(): void {
    this.dialogRef.close();
    this.router.navigate(['/'], { queryParams: { orderId: this.orderId, mode: 'edit' } });
  }

  close(): void {
    this.dialogRef.close();
  }

  private showError(error: unknown): void {
    this.toastService.error(getApiErrorMessage(error) || this.translate.instant('GENERIC_TABLE.DATA_LOAD_ERROR'));
  }
}
