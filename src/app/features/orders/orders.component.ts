import { Component, inject, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';

import { ActivatedRoute, Router } from '@angular/router';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { Subject, debounceTime, distinctUntilChanged, takeUntil } from 'rxjs';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { OrderDetailsDialogComponent } from './dialogs/order-details-dialog/order-details-dialog.component';
import { PackageDialogComponent } from './dialogs/package-dialog/package-dialog.component';
import { FilesDialogComponent } from './dialogs/files-dialog/files-dialog.component';
import { FileService } from '@core/services/file.service';
import { GenericTableComponent, CellButtonClickEvent } from '@shared/generic-table/generic-table.component';
import { Order } from '../interfaces/order.interface';
import { OrderService } from '../services/order.service';
import { HasPermissionDirective } from "@app/core/auth/directives/has-permission.directive";
import { DisableAuthDirective } from '@app/core/auth/directives/disable-auth.directive';
import { ColumnDefinition } from '@app/shared/generic-table/interfaces/column-definition.interface';
import { OrderHistoryDialogComponent } from './dialogs/order-history-dialog/order-history-dialog.component';
import { ChangeOrderNumberDialogComponent } from './dialogs/change-order-number-dialog/change-order-number-dialog.component';
import { MergeOrdersDialogComponent } from './dialogs/merge-orders-dialog/merge-orders-dialog.component';
import { ErpIntegrationService } from '@app/features/services/erp-integration.service';
import { ToastService } from '@core/services/toast.service';
import { getApiErrorMessage } from '@app/core/utils/api-error.util';
import { environment } from '../../../environments/environment';

@Component({
  selector: 'app-orders',
  standalone: true,
  imports: [ReactiveFormsModule, MatButtonModule, MatIconModule, MatDialogModule, MatMenuModule, MatTooltipModule, MatFormFieldModule, MatInputModule, GenericTableComponent, HasPermissionDirective, TranslateModule],
  templateUrl: './orders.component.html',
  styleUrl: './orders.component.scss'
})
export class OrdersComponent implements OnInit, OnDestroy {

  private translate = inject(TranslateService);
  // Services
  orderService = inject(OrderService);
  fileService = inject(FileService);
  dialog = inject(MatDialog);
  router = inject(Router);
  private route = inject(ActivatedRoute);
  private erpService = inject(ErpIntegrationService);
  private toastService = inject(ToastService);
  copiedOrderId: string | null = null;

  // "Entegrasyona Git" butonu — sadece company'nin bir ERP credential
  // kaydı varsa gösterilir (bkz. integration.component.ts'teki aynı
  // is_configured kontrolü — organizations/erp-credential/mine/ credential
  // satırı yoksa is_configured=false döner).
  hasErpCredential = false;

  // "Rastgele Sipariş" test düğmesi — canlı derlemede (production) görünmez.
  readonly isDevelopment = !environment.production;
  isCreatingRandomOrder = false;

  // Tablonun üstündeki arama inputu — order.name, company_relation.
  // target_company.company_name ve order.extra_data (JSON, doluysa) içinde
  // arar. Debounce'lu; backend'e ?search= parametresiyle gidiyor (bkz.
  // OrderViewSet.get_queryset()).
  searchControl = new FormControl('');
  private destroy$ = new Subject<void>();

  @ViewChild(GenericTableComponent) genericTable!: GenericTableComponent<any>;

  // Table configuration
  displayedColumns: string[] = [
    'name',
    'date',
    'company_relation.target_company.company_name',
    'order_details',
    'package',
    'files',
    'customer_view',
    'is_completed',
    'history',
    'created_by',
    'created_at',
  ];

  // Veri-tabanlı opsiyonel sütun: sipariş satırlarında extra_data.order_no
  // doluysa (şu an sadece Sanica ERP importu dolduruyor) 'name'in yanına
  // eklenir. Müşteri adına bakılmaz — başka bir ERP de order_no yazarsa
  // sütun otomatik açılır. Bir kez açılınca sayfa/arama değişse de kapanmaz
  // (sütun titremesin diye).
  private readonly ORDER_NO_COLUMN = 'extra_data.order_no';
  notSortableColumns: string[] = [this.ORDER_NO_COLUMN]; // JSON alanı, sunucuda sıralanamaz

  onDataLoaded(rows: any[]): void {
    if (this.displayedColumns.includes(this.ORDER_NO_COLUMN)) return;
    if (!rows?.some((r) => !!r?.extra_data?.order_no)) return;

    const idx = this.displayedColumns.indexOf('name');
    const next = [...this.displayedColumns];
    next.splice(idx + 1, 0, this.ORDER_NO_COLUMN);
    this.displayedColumns = next; // yeni referans → generic-table ngOnChanges
  }

  columnTypes: { [key: string]: string } = {
    'date': 'date',
    'extra_data.order_no': 'list', // "A,B,C" → alt alta etiketler
    'created_at': 'date',
    'is_completed': 'status'
  };

  // NOT: label alanları çeviri ANAHTARI olarak tutulur (instant() ile önceden
  // çevrilmiş metin DEĞİL) — generic-table bu değerleri `| translate` pipe'ı
  // ile render eder, bu sayede dil değişince başlıklar sayfa yenilemeden
  // güncellenir. tooltip alanları bu kuralın dışında (template'te pipe'sız
  // kullanılıyor), o yüzden instant() ile aynen kalıyor.
  columnDefinitions: ColumnDefinition[] = [
    {
      key: 'name',
      label: 'ORDER.ORDER_NAME',
      type: 'text',
      required: true,
      // order.extra_data doluysa (örn. ERP'den gelen preference/order_no)
      // üzerine gelince tooltip olarak gösterilsin — bkz.
      // GenericTableComponent.getCellTooltip()
      showRowExtraData: true
    },
    {
      key: 'extra_data.order_no',
      label: 'ORDER.ORDER_NO',
      type: 'text',
      required: false
    },
    {
      key: 'date',
      label: 'INVOICE_UPLOAD.ORDER_DATE',
      type: 'text',
      required: true
    },
    {
      key: 'company_relation.target_company.company_name',
      label: 'ORDER.COMPANY_NAME',
      type: 'text',
      required: false
    },
    {
      key: 'order_details',
      label: 'ORDER_DETAILS.TITLE',
      type: 'button',
      required: false,
      buttonConfig: {
        icon: 'list_alt',
        color: 'primary',
        tooltip: this.translate.instant('ORDER.VIEW_PRODUCT_DETAILS'),
        class: 'details-button'
      }
    },
    {
      key: 'package',
      label: 'PALLET.PALLETS',
      type: 'button',
      required: false,
      buttonConfig: {
        icon: 'inventory_2',
        color: 'primary',
        tooltip: this.translate.instant('ORDER.VIEW_PALLET_DETAILS'),
        class: 'package-button'
      }
    },
    {
      key: 'files',
      label: 'ORDER.FILES',
      type: 'button',
      required: false,
      buttonConfig: {
        icon: 'folder',
        color: 'accent',
        tooltip: this.translate.instant('ORDER.VIEW_FILES'),
        class: 'files-button'
      }
    },
    {
      key: 'history',
      label: 'ORDER_HISTORY.TITLE',
      type: 'button',
      required: false,
      buttonConfig: {
        icon: 'history',
        color: 'primary',
        tooltip: this.translate.instant('ORDER.VIEW_HISTORY'),
        class: 'history-button'
      }
    },
    {
      key: 'customer_view',
      label: 'ORDER.CUSTOMER_VIEW',
      type: 'button',
      required: false,
      buttonConfig: {
        icon: 'content_copy',
        color: 'primary',
        tooltip: this.translate.instant('ORDER.COPY_CUSTOMER_LINK'),
        class: 'customer-view-button'
      }
    },
    {
      key: 'is_completed',
      label: 'COMMON.STATUS',
      type: 'status',
      required: false,
    }
  ];

  nestedDisplayColumns: { [key: string]: string } = {
    'company_relation.target_company.company_name': 'ORDER.COMPANY_NAME',
    'order_details': 'ORDER_DETAILS.TITLE',
    'package': 'PALLET.PALLETS',
    'files': 'ORDER.FILES',
    'date': 'INVOICE_UPLOAD.ORDER_DATE',
    'name': 'ORDER.ORDER_NAME',
    'extra_data.order_no': 'ORDER.ORDER_NO',
    'is_completed': 'COMMON.STATUS',
    'history': 'ORDER_HISTORY.TITLE',
    'created_by': 'COMMON.USER',
    'created_at': 'ORDER.CREATION_DATE',
    'customer_view': 'ORDER.CUSTOMER_VIEW',
  };

  filterableColumns: string[] = [
    'name'
  ];

  ngOnInit(): void {
    this.openFilesFromQueryParam();

    this.erpService.getMyCredential().subscribe({
      next: (credential) => (this.hasErpCredential = !!credential?.is_configured),
      error: () => (this.hasErpCredential = false),
    });

    this.searchControl.valueChanges
      .pipe(
        debounceTime(400),
        distinctUntilChanged(),
        takeUntil(this.destroy$),
      )
      .subscribe((value) => this.applySearch(value ?? ''));
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  private applySearch(value: string): void {
    if (!this.genericTable) return;

    const trimmed = value.trim();
    this.genericTable.extraParams = trimmed ? { search: trimmed } : {};

    this.genericTable.currentPage = 0;
    if (this.genericTable.paginator) {
      this.genericTable.paginator.firstPage();
    }
    this.genericTable.loadData();
  }

  /**
   * Entegrasyon sayfasına genel geçiş — integration.component.ts'teki
   * goToOrdersList() ile ayna, kullanıcı iki sayfa arasında hızlıca geçiş
   * yapabilsin diye.
   */
  goToIntegration(): void {
    this.router.navigate(['/integration']);
  }

  clearSearch(): void {
    this.searchControl.setValue('');
  }

  /**
   * Handle button clicks in table cells
   */
  onCellButtonClick(event: CellButtonClickEvent<any>): void {
    const { row, column } = event;

    switch (column) {
      case 'order_details':
        this.openOrderDetailsDialog(row);
        break;
      case 'package':
        this.openPackageDialog(row);
        break;
      case 'files':
        this.openFilesDialog(row);
        break;
      case 'customer_view':
        this.copyCustomerLink(row.id);
        break;
      case 'history':
        this.openHistoryDialog(row);
        break;
    }
  }

  /**
   * Sipariş numarası değiştirme dialog'u.
   * Yetki: orders.change_order_number (menü öğesi appDisableAuth ile korunuyor)
   */
  openChangeOrderNumberDialog(): void {
    const dialogRef = this.dialog.open(ChangeOrderNumberDialogComponent, {
      width: '640px',
      maxWidth: '95vw',
      autoFocus: false,
    });

    dialogRef.afterClosed().subscribe((changed) => {
      if (changed) {
        // Tabloyu tazele — yeni sipariş adı görünsün
        this.genericTable?.loadData();
      }
    });
  }

  /**
   * Siparişleri birleştirme dialog'u.
   * Yetki: orders.merge_orders (menü öğesi appDisableAuth ile korunuyor)
   */
  openMergeOrdersDialog(): void {
    const dialogRef = this.dialog.open(MergeOrdersDialogComponent, {
      width: '640px',
      maxWidth: '95vw',
      autoFocus: false,
    });

    dialogRef.afterClosed().subscribe((merged) => {
      if (merged) {
        // Tabloyu tazele — yeni birleşik sipariş görünsün, kaynak siparişler kalksın
        this.genericTable?.loadData();
      }
    });
  }

  /** Geliştirme ortamı: test için rastgele sipariş üretir ve tabloyu tazeler. */
  createRandomOrder(mixed: boolean): void {
    if (this.isCreatingRandomOrder) return;
    this.isCreatingRandomOrder = true;
    this.orderService.createRandomOrder(mixed).pipe(takeUntil(this.destroy$)).subscribe({
      next: (order) => {
        this.isCreatingRandomOrder = false;
        this.toastService.success(`${order.name} eklendi: ${order.customer}, ${order.item_count} kalem`);
        this.genericTable?.loadData();
      },
      error: (error) => {
        this.isCreatingRandomOrder = false;
        this.toastService.error(getApiErrorMessage(error) || 'Rastgele sipariş oluşturulamadı');
      },
    });
  }

  copyCustomerLink(orderId: string): void {
    const url = `${window.location.origin}/order-view/${orderId}`;
    navigator.clipboard.writeText(url).then(() => {
      this.copiedOrderId = orderId;
      setTimeout(() => this.copiedOrderId = null, 2000);
    });
  }

  /**
 * Open Order History Dialog
 */
  openHistoryDialog(order: Order): void {
    this.dialog.open(OrderHistoryDialogComponent, {
      width: '700px',
      maxWidth: '95vw',
      maxHeight: '85vh',
      data: {
        orderId: order.id,
        orderName: order.name,
        companyName: order.company_relation?.target_company.company_name || 'N/A'
      }
    });
  }

  /**
   * Open Order Details Dialog
   */
  openOrderDetailsDialog(order: Order): void {
    this.dialog.open(OrderDetailsDialogComponent, {
      width: '90%',
      maxWidth: '1200px',
      height: '80vh',
      data: {
        orderId: order.id,
        orderName: order.name,
        companyName: order.company_relation?.target_company.company_name || 'N/A'
      }
    });
  }

  /**
   * Open Package Dialog
   */
  openPackageDialog(order: Order): void {
    this.dialog.open(PackageDialogComponent, {
      width: '90%',
      maxWidth: '1200px',
      height: '80vh',
      data: {
        orderId: order.id,
        orderName: order.name,
        companyName: order.company_relation?.target_company.company_name || 'N/A'
      }
    });
  }

  /**
   * Open Files Dialog
   */
  openFilesDialog(order: Order, refreshOnReportReady = false): void {
    this.dialog.open(FilesDialogComponent, {
      width: '800px',
      maxHeight: '80vh',
      data: {
        orderId: order.id,
        orderName: order.name,
        companyName: order.company_relation?.target_company.company_name || 'N/A',
        refreshOnReportReady
      }
    });
  }

  /**
   * Sevkiyat tamamlandıktan sonra (şirketin post_complete_action'ı
   * 'open_files_dialog' ise) stepper "?openFiles=<orderId>" ile yönlendirir:
   * ilgili siparişin dosya dialogunu aç ve parametreyi URL'den temizle.
   */
  private openFilesFromQueryParam(): void {
    const orderId = this.route.snapshot.queryParamMap.get('openFiles');
    if (!orderId) return;

    this.router.navigate([], { queryParams: { openFiles: null }, queryParamsHandling: 'merge', replaceUrl: true });

    this.orderService.getById(orderId).pipe(takeUntil(this.destroy$)).subscribe({
      // Raporlar "Bitir"den sonra arka planda üretiliyor; dialog hazır olunca yenilenir.
      next: (order) => this.openFilesDialog(order, true),
      error: () => { /* sessiz: kullanıcı listeden kendisi açabilir */ },
    });
  }

  /**
   * Handle row click - Navigate to edit page
   */
  onRowClick(order: Order): void {
    this.editOrder(order);
  }

  /**
   * Navigate to order edit page
   * ÖNEMLİ: Bu metod olduğu gibi kalacak, değiştirilmeyecek!
   */
  editOrder(order: Order): void {
    if (!order) {
      return;
    }

    const orderId = order.id;

    // Ana sayfaya orderId ile yönlendir
    this.router.navigate(['/'], {
      queryParams: {
        orderId: orderId,
        mode: 'edit'
      }
    });
  }

  /**
   * Get file icon based on file type
   */
  getFileIcon(fileType: string | null): string {
    if (!fileType) return 'insert_drive_file';

    const type = fileType.toLowerCase();

    if (type.includes('pdf')) {
      return 'picture_as_pdf';
    } else if (type.includes('image') || type.includes('jpg') || type.includes('jpeg') || type.includes('png')) {
      return 'image';
    } else if (type.includes('excel') || type.includes('sheet') || type.includes('xlsx') || type.includes('xls')) {
      return 'table_chart';
    } else if (type.includes('word') || type.includes('doc')) {
      return 'description';
    } else if (type.includes('zip') || type.includes('rar') || type.includes('archive')) {
      return 'folder_zip';
    } else if (type.includes('text') || type.includes('txt')) {
      return 'article';
    } else if (type.includes('video')) {
      return 'videocam';
    } else if (type.includes('audio')) {
      return 'audiotrack';
    }

    return 'insert_drive_file';
  }
}
