import {
  Component,
  OnDestroy,
  ViewChild,
  inject,
  ChangeDetectorRef,
  OnInit,
  EventEmitter,
  Output,
  ChangeDetectionStrategy,
  signal,
  effect,
  untracked,
  computed
} from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { MatButton } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

import { firstValueFrom, forkJoin, Subject } from 'rxjs';
import { takeUntil, finalize, map, take, withLatestFrom } from 'rxjs/operators';

import { Store } from '@ngrx/store';
import { MatDialog } from '@angular/material/dialog';
import { ToastService } from '@core/services/toast.service';
import { CancelConfirmationDialogComponent } from '@shared/cancel-confirmation-dialog/cancel-confirmation-dialog.component';
import { ThreeJSTruckVisualizationComponent } from '@shared/threejs-truck-visualization/threejs-truck-visualization.component';

import { AppState, selectRemainingProducts, selectStep3IsDirty, selectOrderId, selectIsEditMode, selectHasRevisedOrder, selectOrderResult, selectOrderResultId, selectStep3CurrentViewType, selectStep3ReportFiles, selectActiveShipmentIndex, selectIsMultiShipment, selectShipments, selectCurrentStep, selectStep2IsDirty, selectAllowUnplaced } from '@app/store';
import { StepperUiActions } from '@app/store/stepper/actions/stepper-ui.actions';
import { StepperResultActions } from '@app/store/stepper/actions/stepper-result.actions';
import { StepperInvoiceUploadActions } from '@app/store/stepper/actions/stepper-invoice-upload.actions';
import { StepperPackageActions } from '@app/store/stepper/actions/stepper-package.actions';
import { LoadedResult, ReportFile, ResultStepService } from './result-step.service';
import { PackagePosition } from '@app/features/interfaces/order-result.interface';
import { DisableAuthDirective } from '@app/core/auth/directives/disable-auth.directive';
import { HasPermissionDirective } from '@app/core/auth/directives/has-permission.directive';
import { getApiErrorMessage } from '@app/core/utils/api-error.util';
import { OrderFillAnalysisService } from '@features/services/order-fill-analysis.service';
import { OrderFillAnalysis } from '@features/interfaces/order-fill-analysis.interface';
import { PackageService } from '@features/services/package.service';
import { RepositoryService } from '@features/stepper/services/repository.service';
import { FillAnalysisDialogComponent } from './fill-analysis-dialog/fill-analysis-dialog.component';
import { OrderFeedbackService } from '@features/services/order-feedback.service';
import { FeedbackSectionKey } from '@features/interfaces/order-feedback.interface';
import { FeedbackReactionComponent } from '../feedback-reaction/feedback-reaction.component';
import { FeedbackDialogComponent, FeedbackDialogResult } from '../feedback-dialog/feedback-dialog.component';

@Component({
  selector: 'app-result-step',
  standalone: true,
  imports: [MatButton, MatIconModule, ThreeJSTruckVisualizationComponent, TranslateModule, DisableAuthDirective, HasPermissionDirective, FeedbackReactionComponent],
  templateUrl: './result-step.component.html',
  styleUrl: './result-step.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ResultStepComponent implements OnInit, OnDestroy {

  private translate = inject(TranslateService);
  @ViewChild('threeJSComponent') threeJSComponent!: ThreeJSTruckVisualizationComponent;
  @Output() shipmentCompleted = new EventEmitter<string | undefined>();
  
  // Services
  private readonly destroy$ = new Subject<void>();
  private readonly store = inject(Store<AppState>);
  private readonly dialog = inject(MatDialog);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly toastService = inject(ToastService);
  private readonly resultStepService = inject(ResultStepService);
  private readonly fillAnalysisService = inject(OrderFillAnalysisService);
  private readonly feedbackService = inject(OrderFeedbackService);
  private readonly packageService = inject(PackageService);
  private readonly repositoryService = inject(RepositoryService);

  /** Her başarılı hesaplamada artar; beğen/beğenme butonlarını sıfırlar. */
  readonly calcVersion = signal(0);

  // Doluluk önerileri hazırlanırken butonda spinner için
  readonly fillAnalysisLoading = signal(false);

  // Signals

  public orderIdSignal = this.store.selectSignal(selectOrderId);
  readonly isLoadingSignal = signal(false);
  // ÖNEMLİ: Bu, "aktif sevkiyatın şu an paketi var mı" değil, "bu sipariş
  // için bir hesaplama sonucu var mı" sorusuna cevap vermeli. Önceden
  // orderResultSignal()?.length > 0'a (yani SADECE aktif sevkiyatın paket
  // sayısına) bakıyordu — bu yüzden kullanıcı aktif sevkiyattaki TÜM
  // paketleri silince (deletedPackages'a taşınınca) bu signal false oluyor,
  // result-step.component.html'deki
  // `@if (hasResultsSignal() && !hasThreeJSError)` şartı düşüyor ve TÜM
  // <app-threejs-truck-visualization> component'i (canvas, sahne, kamera,
  // her şey) DESTROY ediliyordu — kullanıcının "threejs destroy oluyor,
  // uçuyor" dediği tam olarak buydu: paket geri eklenince component'in
  // SIFIRDAN yeniden oluşturulması. orderResultId bir hesaplama tamamlanınca
  // set edilir ve sadece resetStep3State'te (tamamen yeni baştan başlarken)
  // temizlenir — aktif sevkiyattaki paket sayısından bağımsızdır, bu yüzden
  // doğru sinyal budur.
  readonly hasResultsSignal = computed(() =>
    !!this.orderResultIdSignal()
  );
  readonly isDirtySignal = this.store.selectSignal(selectStep3IsDirty);
  private readonly isEditModeSignal = this.store.selectSignal(selectIsEditMode);
  private readonly hasRevisedOrderSignal = this.store.selectSignal(selectHasRevisedOrder);
  /** Şirket politikası (backend şema politikası): yerleşmeyen paletlerle kayıt/rapor serbest mi (örn. Sanica). */
  readonly allowUnplaced = this.store.selectSignal(selectAllowUnplaced);
  readonly remainingProducts = this.store.selectSignal(selectRemainingProducts);

  readonly orderResultSignal = this.store.selectSignal(selectOrderResult);
  readonly reportFilesSignal = this.store.selectSignal(selectStep3ReportFiles);
  readonly orderResultIdSignal = this.store.selectSignal(selectOrderResultId);
  readonly currentViewTypeSignal = this.store.selectSignal(selectStep3CurrentViewType);
  readonly currentStep = this.store.selectSignal(selectCurrentStep);
  // Signal ekle
  readonly isMultiShipmentSignal = signal(false);

  // Çoklu sevkiyatı ayrı siparişlere bölme onayı (yetki + multi-shipment
  // gerekli — bkz. result-step.component.html, orders.split_shipments)
  splitShipmentsChecked = false;

  // Computed
  readonly canCompleteShipment = computed(() =>
    this.hasResultsSignal() && !this.isLoadingSignal()
  );

  // Data
  piecesData: PackagePosition[] = [];
  originalPiecesData: any[] = [];

  // UI State
  isLoading = false;
  hasThreeJSError = false;
  optimizationProgress = 0;

  linkCopied = false;

  // File download
  private pendingFileName = signal<string | null>(null);

  /**
   * Effect: Auto-open file after save
   */
  private fileOpenEffect = effect(() => {
    const isDirty = this.isDirtySignal();
    // Store'daki güncel dosya listesini al
    const currentReportFiles = this.reportFilesSignal();

    if (!isDirty) {
      untracked(() => {
        // Hangi tip dosyayı bekliyorduk?
        const pendingName = this.pendingFileName();

        if (pendingName && currentReportFiles?.length > 0) {
          // YENİ LİSTEDEN GÜNCEL DOSYAYI BUL
          const newFileObj = currentReportFiles.find(f => (f.type) === pendingName);

          if (newFileObj) {
            // Güncel nesne ile aç
            this.resultStepService.openFile(newFileObj);
          } else {
            // Nadir durum: Dosya yeni listede yoksa uyarı verilebilir
            console.warn('Beklenen dosya yeni listede bulunamadı');
          }

          // Beklemeyi temizle
          this.pendingFileName.set(null);
        }
      });
    }
  });

  // ── Dosyalar için "son halini raporlardan görebilirsiniz" hatırlatması ──
  // Her isDirty'de değil, en fazla FILES_HINT_INTERVAL_MS'de bir gösterilir;
  // 8 sn sonra kendiliğinden kapanır, kullanıcı da kapatabilir.
  private static readonly FILES_HINT_KEY = 'resultFilesHintLastShown';
  private static readonly FILES_HINT_INTERVAL_MS = 2 * 60 * 1000;
  private static readonly FILES_HINT_DURATION_MS = 12000;
  readonly showFilesHint = signal(false);
  private filesHintTimer: ReturnType<typeof setTimeout> | null = null;

  private filesHintEffect = effect(() => {
    const dirty = this.isDirtySignal();
    untracked(() => {
      if (!dirty) {
        this.hideFilesHint();
        return;
      }
      if (this.showFilesHint() || !this.canShowFilesHint()) return;
      this.showFilesHint.set(true);
      this.filesHintTimer = setTimeout(
        () => this.hideFilesHint(), ResultStepComponent.FILES_HINT_DURATION_MS
      );
    });
  });

  private canShowFilesHint(): boolean {
    const now = Date.now();
    try {
      const last = Number(localStorage.getItem(ResultStepComponent.FILES_HINT_KEY) || 0);
      if (now - last < ResultStepComponent.FILES_HINT_INTERVAL_MS) return false;
      localStorage.setItem(ResultStepComponent.FILES_HINT_KEY, String(now));
    } catch { /* storage yoksa her seferinde gösterme riski yerine göster */ }
    return true;
  }

  hideFilesHint(): void {
    if (this.filesHintTimer) {
      clearTimeout(this.filesHintTimer);
      this.filesHintTimer = null;
    }
    if (this.showFilesHint()) this.showFilesHint.set(false);
  }

  constructor() { }


  ngOnInit(): void {
      this.isMultiShipmentSignal.set(this.store.selectSignal(selectIsMultiShipment)());

      // Geri bildirim: ekran görüntüsü + ekrandaki son yerleşim sağlayıcıları
      // (dialog ve çıkış guard'ı kullanır).
      this.feedbackService.screenshotProvider = () =>
        this.threeJSComponent?.captureScreenshot() ?? null;
      this.feedbackService.resultProvider = async () => {
        if (!this.hasResultsSignal()) return null;
        return this.resultStepService.formatAllShipmentsForResult();
      };
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    this.feedbackService.screenshotProvider = null;
    this.feedbackService.resultProvider = null;
  }

  copyCustomerLink(): void {
    const url = `${window.location.origin}/order-view/${this.orderIdSignal()}`;
    navigator.clipboard.writeText(url).then(() => {
      this.linkCopied = true;
    });
  }

  // ========================================
  // BINPACKING CALCULATION
  // ========================================
  /**
   * "Optimizasyonu Çalıştır" tıklaması. Sonuç zaten varsa ve kullanıcı elle
   * düzenleme yaptıysa (kaydedilmemiş: isDirty, kaydedilmiş: backend'in
   * algoritma çıktısı ile güncel yerleşim farkı) önce onay istenir; yeniden
   * hesaplama manuel değişiklikleri sıfırlar ve raporları baştan üretir.
   */
  calculateBinpacking(): void {
    if (!this.hasResultsSignal()) {
      this.runBinpackingCalculation();
      return;
    }

    if (this.isDirtySignal()) {
      this.confirmRecalculation();
      return;
    }

    const orderId = this.orderIdSignal();
    if (!orderId) {
      this.runBinpackingCalculation();
      return;
    }

    this.feedbackService.getStatus(orderId, true).pipe(take(1), takeUntil(this.destroy$)).subscribe({
      next: (status) => {
        if (status?.placement?.changed) {
          this.confirmRecalculation();
        } else {
          this.runBinpackingCalculation();
        }
      },
      // Durum alınamazsa kullanıcıyı bloklama
      error: () => this.runBinpackingCalculation(),
    });
  }

  private confirmRecalculation(): void {
    this.dialog.open(CancelConfirmationDialogComponent, {
      width: '440px',
      maxWidth: '95vw',
      disableClose: true,
      panelClass: 'cancel-confirmation-dialog',
      data: {
        header: 'RESULT_STEP.RECALC_HEADER',
        title: 'RESULT_STEP.RECALC_TITLE',
        info: 'RESULT_STEP.RECALC_INFO',
        confirmButtonText: 'RESULT_STEP.RECALC_CONFIRM',
        rejectButtonText: 'RESULT_STEP.RECALC_CANCEL',
        showYesButton: true,
      },
    }).afterClosed().pipe(takeUntil(this.destroy$)).subscribe((confirmed) => {
      if (confirmed === true) {
        this.runBinpackingCalculation();
      }
    });
  }

  private runBinpackingCalculation(): void {

    this.isLoading = true;
    this.isLoadingSignal.set(true);
    this.optimizationProgress = 0;

    this.startProgressSimulation();

    // Revize SADECE step2'de (paket/palet ekranı) GERÇEKTEN kaydedilmiş
    // bir değişiklik varsa sayılmalı. selectStep3IsDirty burada YANLIŞ
    // olurdu — step3 içindeki (result ekranı) sürükle/sil gibi işlemleri
    // yansıtır, "yeniden hesapla"nın kendisi bir değişiklik değildir.
    // selectStep2IsDirty de (computed selectIsPackagesDirty DEĞİL) KALICI
    // bir bayrak: upsertManySuccess ile bir kez true olur ve sadece
    // originalPackages/packages tekrar eşitlendiği için false'a dönmez —
    // bkz. stepper-package.reducer.ts → applyBackendPackagesAfterSave.
    this.store.select(selectIsEditMode).pipe(
      take(1),
      withLatestFrom(
        this.store.select(selectHasRevisedOrder),
        this.store.select(selectStep2IsDirty)
      )
    ).subscribe(([isEditMode, hasRevised, isPackagesDirty]) => {
      if (isEditMode && !hasRevised && isPackagesDirty) {
        this.store.select(selectOrderId).pipe(take(1)).subscribe(orderId => {
          this.store.dispatch(StepperUiActions.reviseOrder({ orderId }));
        });
      }
    });

    this.resultStepService
      .calculateAndGenerateReport(this.isMultiShipmentSignal())
      .pipe(
        takeUntil(this.destroy$),
        finalize(() => {
          this.stopProgressSimulation();
          this.isLoading = false;
          this.isLoadingSignal.set(false);
          this.optimizationProgress = 100;
          this.cdr.markForCheck();
        })
      )
      .subscribe({
        next: (result) => {
          this.showResult(result);

          this.toastService.success(this.translate.instant('RESULT_STEP.PACKAGING_SUCCESS'));
          if (result.turnedCount > 0) {
            this.toastService.info(
              this.translate.instant('RESULT_STEP.TURNED_PALLETS', { count: result.turnedCount }));
          }
          this.calcVersion.update(v => v + 1);

          // Not: yerleşmeyen palet olması tek başına isDirty YAPMAZ — sonuç
          // backend'den yeni geldi ve zaten kayıtlı. isDirty sadece kullanıcı
          // yerleşmeyen sayısını değiştirdiğinde (tır⇄plate) açılır.

          this.cdr.markForCheck();

          // Hesap + OrderResult hazır → tır doluluk önerileri
          this.runFillAnalysisAfterCalculation();
        },
        error: (error) => {
          this.store.dispatch(StepperUiActions.setGlobalError({
            error: {
              message: this.translate.instant('RESULT_STEP.OPTIMIZATION_ERROR') + (error.message || error),
              code: error.status?.toString(),
              stepIndex: 2
            }
          }));

          this.toastService.error(this.getErrorMessage(error));
        }
      });
  }

  /** Backend'den gelen yerleşimi store'a ve 3D sahneye koyar. */
  private showResult(result: LoadedResult): void {
    this.store.dispatch(StepperResultActions.setOrderResultId({
      orderResultId: result.orderResultId
    }));

    // -1 işaretli satırları her shipment'tan ayıkla, deleted havuzuna topla
    const allShipments = result.shipments && result.shipments.length > 0
      ? result.shipments
      : [result.orderResult];

    const deletedRows: PackagePosition[] = [];
    const cleanShipments: PackagePosition[][] = allShipments.map(shipment => {
      const valid = shipment.filter(row => row[0] !== -1);
      const invalid = shipment.filter(row => row[0] === -1);
      deletedRows.push(...invalid);
      return valid;
    });

    const firstShipmentResult = cleanShipments[0] ?? [];

    this.threeJSComponent?.suppressNextStoreSync();
    this.store.dispatch(StepperResultActions.loadOrderResultSuccess({
      orderResult: firstShipmentResult,
      reportFiles: result.reportFiles,
      shipments: result.isMultiShipment ? cleanShipments : [],
      isMultiShipment: result.isMultiShipment,
      deletedPackages: deletedRows
    }));

    this.threeJSComponent?.reset();
    this.threeJSComponent?.safeProcessData();
    // Yeni hesap: paletler arka kapıdan sırayla içeri kayar (sadece görsel)
    this.threeJSComponent?.playLoadAnimation();
  }

  // ========================================
  // TIR DOLULUK ÖNERİLERİ
  // ========================================

  /** Pencere kendiliğinden ancak kayda değer bir öneri varsa açılır (tonaj % + hacim % puanı). */
  private static readonly AUTO_OPEN_MIN_GAIN = 5;
  readonly suggestionCount = signal(0);

  /**
   * Hesaplama bittikten sonra önerileri arka planda hazırlar (sonuç
   * gösterimini geciktirmez). Hata olursa sessizce geçer — analiz opsiyonel.
   */
  private runFillAnalysisAfterCalculation(): void {
    const orderId = this.orderIdSignal();
    if (!orderId) return;

    this.suggestionCount.set(0);
    this.fillAnalysisLoading.set(true);
    this.fillAnalysisService.analyze(orderId).pipe(
      takeUntil(this.destroy$),
      finalize(() => {
        this.fillAnalysisLoading.set(false);
        this.cdr.markForCheck();
      })
    ).subscribe({
      next: (analysis) => {
        const { suggestions, shipments } = analysis.result;
        this.suggestionCount.set(suggestions.length);
        const mustFix = shipments.some(s => s.overweight || s.current.unplaced > 0);
        const worthIt = suggestions.some(s => s.gain >= ResultStepComponent.AUTO_OPEN_MIN_GAIN);
        if (suggestions.length && (mustFix || worthIt)) {
          this.showFillAnalysisDialog(orderId, analysis);
        }
      },
      error: () => { /* analiz opsiyonel — sessiz geç */ },
    });
  }

  /** Butondan: siparişin ekrandaki haline ait önerileri gösterir. */
  async openFillAnalysis(): Promise<void> {
    const orderId = this.orderIdSignal();
    if (!orderId || this.fillAnalysisLoading()) return;

    // Elle yapılan taşıma/çıkarma henüz kaydedilmediyse önce kaydet:
    // öneriler backend'deki yerleşime göre hesaplanır.
    if (this.isDirtySignal()) {
      this.fillAnalysisLoading.set(true);
      try {
        await this.resultStepService.persistOrderResult();
      } catch (error) {
        this.toastService.error(this.getErrorMessage(error));
        return;
      } finally {
        this.fillAnalysisLoading.set(false);
      }
    }
    this.showFillAnalysisDialog(orderId);
  }

  private showFillAnalysisDialog(orderId: string, analysis?: OrderFillAnalysis): void {
    this.dialog.open(FillAnalysisDialogComponent, {
      width: '820px',
      maxWidth: '95vw',
      maxHeight: '90vh',
      autoFocus: false,
      data: {
        orderId,
        analysis,
        needsRevision: () => this.isEditModeSignal() && !this.hasRevisedOrderSignal(),
        reloadOrder: (revised: boolean) => this.reloadOrder(orderId, revised),
      },
    });
  }

  /**
   * Öneri backend'de siparişe uygulandı / geri alındı: adetler, paketler ve
   * yerleşim yeniden okunur. Raporlar arka planda üretilir, kullanıcı beklemez;
   * hazır olana kadar "kaydedilmedi" işareti eski raporun açılmasını önler.
   */
  private async reloadOrder(orderId: string, revised: boolean): Promise<void> {
    if (revised) {
      this.store.dispatch(StepperUiActions.reviseOrderSuccess());
    }
    this.suggestionCount.set(0);
    const { orderDetails, packages, result } = await firstValueFrom(forkJoin({
      orderDetails: this.repositoryService.orderDetails(orderId),
      packages: this.packageService.getAll({ order_id: orderId, limit: 1000 }).pipe(map(r => r.results)),
      result: this.resultStepService.loadResult(orderId),
    }));
    this.store.dispatch(StepperInvoiceUploadActions.upsertManySuccess({ orderDetails }));
    this.store.dispatch(StepperPackageActions.loadPackagesSuccess({ packages }));
    this.showResult({ ...result, reportFiles: this.reportFilesSignal() });
    this.store.dispatch(StepperResultActions.setIsDirty({ isDirty: true }));
    this.store.dispatch(StepperResultActions.createReportFile({ orderId }));
    this.calcVersion.update(v => v + 1);
    this.cdr.markForCheck();
  }

  // ========================================
  // PROGRESS SIMULATION
  // ========================================

  private progressInterval: any = null;

  private startProgressSimulation(): void {
    if (this.progressInterval) {
      clearInterval(this.progressInterval);
    }

    this.progressInterval = setInterval(() => {
      if (this.optimizationProgress < 70) {
        const increment = Math.random() * 8 + 2;
        this.optimizationProgress = Math.min(70, this.optimizationProgress + increment);
        this.cdr.markForCheck();
      }
    }, 500);
  }

  private stopProgressSimulation(): void {
    if (this.progressInterval) {
      clearInterval(this.progressInterval);
      this.progressInterval = null;
    }
  }

  // ========================================
  // FILE HANDLING
  // ========================================

  onFileClick(event: Event, file: any): void {
    event.preventDefault();

    if (!file?.file) {
      this.toastService.warning(this.translate.instant('RESULT_STEP.FILE_NOT_FOUND'));
      return;
    }

    if (this.isDirtySignal()) {
      try {
        // DEĞİŞİKLİK BURADA:
        // Dosyanın tamamını değil, onu yeni listede bulmamızı sağlayacak ID'sini kaydediyoruz.
        // Not: file.type, file.name veya file.id hangisi unique ise onu kullanın.
        this.pendingFileName.set(file.type);

        this.completeOrder(false);
      } catch (error) {
        this.toastService.error(this.translate.instant('RESULT_STEP.SAVE_ERROR'));
      }
    } else {
      this.resultStepService.openFile(file);
    }
  }

  trackByFileId(index: number, file: ReportFile): any {
    return file?.id || file?.name || index;
  }

  formatFileSize(bytes: number): string {
    return this.resultStepService.formatFileSize(bytes);
  }

  getFileIcon(fileType: string | null): string {
    return this.resultStepService.getFileIcon(fileType);
  }

  // ========================================
  // NAVIGATION
  // ========================================

  goPreviousStep(): void {
    this.store.dispatch(StepperUiActions.navigateToStep({ stepIndex: 1 }));
  }

  completeShipment(): void {
    if (!this.hasResultsSignal()) {
      this.toastService.warning(this.translate.instant('RESULT_STEP.COMPLETE_OPTIMIZATION_FIRST'));
      return;
    }

    this.requestFeedbackThenComplete();
  }

  /**
   * Tamamlamadan önce geri bildirim: kullanıcı sonucu değiştirdiyse (ya da
   * hesaplama sonrası paket/yerleşim farkı varsa) geri bildirim ZORUNLU;
   * değişiklik yoksa doğrudan tamamlanır (beğen/beğenme butonları zaten var).
   */
  private requestFeedbackThenComplete(): void {
    const orderId = this.orderIdSignal();
    const screenDirty = this.isDirtySignal();
    // Yerleşmeyen palet varsa (ve şirket buna izin vermiyorsa) tamamlama zaten
    // uyarıyla bloklanır — önce onu çöz.
    if (!this.allowUnplaced() && (this.threeJSComponent?.deletedPackagesSignal()?.length ?? 0) > 0) {
      this.completeOrder(true);
      return;
    }
    if (!orderId) {
      this.completeOrder(true);
      return;
    }

    this.feedbackService.getStatus(orderId).pipe(takeUntil(this.destroy$)).subscribe({
      next: (status) => {
        const sections: FeedbackSectionKey[] = [];
        if (status.packages.changed) sections.push('packages');
        // Yerleşmeyen palet kendi başına geri bildirim sebebi, ama izinli şirketlerde değil.
        const unplacedNeedsFeedback = !this.allowUnplaced() && status.placement.unplaced_now > 0;
        if (screenDirty || status.placement.changed || unplacedNeedsFeedback) {
          sections.push('placement');
        }
        if (!(screenDirty || status.required) || sections.length === 0) {
          this.completeOrder(true);
          return;
        }
        this.openFeedbackDialog(orderId, sections);
      },
      // Durum alınamazsa kullanıcıyı bloklama; sadece ekrandaki değişikliğe bak
      error: () => {
        if (screenDirty) {
          this.openFeedbackDialog(orderId, ['placement']);
        } else {
          this.completeOrder(true);
        }
      },
    });
  }

  private openFeedbackDialog(orderId: string, sections: FeedbackSectionKey[]): void {
    this.dialog.open<FeedbackDialogComponent, any, FeedbackDialogResult>(FeedbackDialogComponent, {
      width: '560px',
      maxWidth: '95vw',
      disableClose: true,
      autoFocus: false,
      data: {
        orderId,
        trigger: 'complete',
        required: true,
        initialSections: sections,
      },
    }).afterClosed().subscribe(result => {
      if (result === 'sent') {
        this.completeOrder(true);
      }
    });
  }

  // ========================================
  // ORDER COMPLETION
  // ========================================

  async completeOrder(resetStepper: boolean): Promise<void> {
    try {
      const deletedPackages = this.threeJSComponent?.deletedPackagesSignal() || [];

      if (deletedPackages.length > 0 && !this.allowUnplaced()) {
        await this.warningDialog();
      } else {
        // İzinli şirketlerde yerleşmeyenler -1 satırı olarak kaydedilir (raporlar
        // bunları OrderResult'tan okur); diğerlerinde buraya hiç düşmez.
        const formatted = this.allowUnplaced()
          ? await this.resultStepService.buildPersistPayload()
          : await this.resultStepService.formatAllShipmentsForResult();
        this.submitOrderResult(formatted, resetStepper);
      }
    } catch (error) {
      this.toastService.error(this.translate.instant('RESULT_STEP.ORDER_COMPLETE_ERROR'));
    }
  }

  /**
   * Handle deleted packages confirmation
   */
  private async warningDialog(): Promise<void> {
    this.dialog.open(CancelConfirmationDialogComponent, {
      width: '400px',
      maxWidth: '95vw',
      disableClose: true,
      panelClass: 'cancel-confirmation-dialog',
      data: {
        header: this.translate.instant('RESULT_STEP.UNPLACED_PACKAGES'),
        title: this.translate.instant('RESULT_STEP.UNPLACED_PACKAGES_MESSAGE'),
        info: this.translate.instant('RESULT_STEP.CHECK_PACKAGES_MESSAGE'),
        rejectButtonText: this.translate.instant('COMMON.OK'),
        showYesButton: false
      }
    });
  }

  /**
   * Submit order result to store
   */
  private submitOrderResult(orderResult: { shipments: any[] }, resetStepper: boolean): void {
    // orderId'yi burada yakala — resultStepSubmit dispatch edilir edilmez
    // (resetStepper true ise) stepper state'i senkron sıfırlanabiliyor.
    const orderId = this.orderIdSignal();

    this.store.dispatch(StepperResultActions.resultStepSubmit({
      orderId,
      orderResult,
      resetStepper
    }));

    // Çoklu sevkiyatı ayrı siparişlere bölme — sadece gerçek "Bitir" anında
    // (resetStepper true), çoklu sevkiyat açıkken ve checkbox işaretliyse.
    if (resetStepper && this.isMultiShipmentSignal() && this.splitShipmentsChecked) {
      this.store.dispatch(StepperResultActions.splitShipments({ orderId }));
    }

    if (resetStepper) {
      this.piecesData = [];
      this.originalPiecesData = [];
    }

    // orderId yalnızca gerçek "Bitir"de (resetStepper) gönderilir; dosyaya tıklama
    // gibi ara kayıtlarda şirket yönlendirmesi (post_complete_action) tetiklenmemeli.
    this.shipmentCompleted.emit(resetStepper ? orderId : undefined);
    this.toastService.success(this.translate.instant('RESULT_STEP.ORDER_COMPLETED'));
  }

  // ========================================
  // THREE.JS ERROR HANDLING
  // ========================================

  onThreeJSError(error: any): void {
    this.hasThreeJSError = true;
    this.toastService.error(this.translate.instant('RESULT_STEP.VISUALIZATION_3D_ERROR'));
    this.cdr.detectChanges();
  }

  // ========================================
  // UTILITIES
  // ========================================

  private getErrorMessage(error: any): string {
    if (error?.status === 0) {
      return this.translate.instant('RESULT_STEP.CONNECTION_ERROR');
    }

    // Backend'in dil destekli mesajı varsa onu göster (merkezi hata şekli)
    const backendMsg = getApiErrorMessage(error);
    if (backendMsg) {
      return backendMsg;
    }

    if (error?.status >= 500) {
      return this.translate.instant('RESULT_STEP.SERVER_ERROR');
    } else if (error?.status >= 400) {
      return this.translate.instant('RESULT_STEP.REQUEST_ERROR');
    }
    return this.translate.instant('RESULT_STEP.UNEXPECTED_ERROR');
  }

  /**
   * Component'i başlangıç haline getirir
   * - Tüm state'leri temizler
   * - Progress simulation'ı durdurur
   * - Three.js component'i reset eder
   */
  resetComponent(): void {
    this.stopProgressSimulation();

    this.isLoadingSignal.set(false);
    this.pendingFileName.set(null);

    this.piecesData = [];
    this.originalPiecesData = [];

    this.isLoading = false;
    this.hasThreeJSError = false;
    this.optimizationProgress = 0;

    if (this.threeJSComponent) {
      this.threeJSComponent.reset();
    }

    this.store.dispatch(StepperResultActions.resetStep3State());

    this.cdr.markForCheck();
  }
}

