import { computed, inject, Injectable, signal } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { firstValueFrom, Observable } from 'rxjs';
import { ApiService } from '@core/services/api.service';
import { LanguageService } from '@app/core/services/language.service';
import { SKIP_LOADING } from '@app/shared/loading/skip-loading.token';
import { OrderPreparation, PreparedOrder } from '@features/interfaces/order-preparation.interface';

const POLL_MS = 1000;
const MAX_POLL_ERRORS = 10;

const isActive = (p?: OrderPreparation) => p?.status === 'queued' || p?.status === 'running';

/**
 * "Hazırla" işlerinin durumu. İşler sunucuda yürür; burada sadece izlenir.
 * Süren iş varken tek bir istekle hepsi birden sorulur, iş kalmayınca durur.
 */
@Injectable({ providedIn: 'root' })
export class OrderPreparationService {
  private readonly http = inject(HttpClient);
  private readonly api = inject(ApiService);
  private readonly language = inject(LanguageService);

  private readonly states = signal<Record<string, OrderPreparation>>({});
  private readonly activeIds = computed(() =>
    Object.values(this.states()).filter(isActive).map(p => p.order_id));
  private timer: ReturnType<typeof setTimeout> | null = null;
  private errors = 0;
  /** Başlatma isteği henüz dönmemiş siparişler */
  private readonly starting = new Set<string>();

  private get url(): string {
    return `${this.api.getApiUrl()}/orders/order-preparations/`;
  }

  private get silent() {
    return { context: new HttpContext().set(SKIP_LOADING, true) };
  }

  state(orderId: string | null | undefined): OrderPreparation | undefined {
    return orderId ? this.states()[orderId] : undefined;
  }

  isActive(orderId: string | null | undefined): boolean {
    return isActive(this.state(orderId));
  }

  /** Siparişlerin durumunu getirir; süren varsa izlemeye başlar. */
  async load(orderIds: string[]): Promise<void> {
    if (!orderIds.length) return;
    const found = await firstValueFrom(this.http.get<OrderPreparation[]>(
      this.url, { ...this.silent, params: { order_ids: orderIds.join(',') } }));
    this.states.update(states => {
      const next = { ...states };
      orderIds.filter(id => !this.starting.has(id)).forEach(id => delete next[id]);
      // Başlatılırken sunucu hâlâ ESKİ sonucu dönebilir: sadece süren durum kabul edilir
      found.filter(p => isActive(p) || !this.starting.has(p.order_id)).forEach(p => next[p.order_id] = p);
      return next;
    });
    this.schedule();
  }

  /**
   * İşi başlatır. keepPackages: paletler aynı kalır, sadece tır yeniden
   * dizilir (tek tıra sığmayınca "çoklu tırla hesapla").
   */
  async start(orderId: string, options: { multiShipment?: boolean; keepPackages?: boolean } = {}): Promise<void> {
    const previous = this.state(orderId);
    this.set({
      order_id: orderId, order_name: previous?.order_name ?? '', status: 'queued', step: null, error: '',
      unplaced: 0, trucks: 0, suggestions: 0,
    });
    this.starting.add(orderId);
    // Yanıtı bekleme: kuyruksuz çalışan ortamda (dev) istek iş bitince döner
    this.schedule();
    try {
      const state = await firstValueFrom(this.http.post<OrderPreparation>(`${this.url}${orderId}/start/`, {
        multi_shipment: !!options.multiShipment,
        keep_packages: !!options.keepPackages,
        lang: this.language.getCurrentLanguage(),
      }, this.silent));
      this.starting.delete(orderId);
      this.set(state);
      this.schedule();
    } catch (error) {
      this.starting.delete(orderId);
      this.forget(orderId);
      if (previous) this.set(previous);
      throw error;
    }
  }

  getPallets(orderId: string): Observable<PreparedOrder> {
    return this.http.get<PreparedOrder>(`${this.url}${orderId}/pallets/`, this.silent);
  }

  /** Örn. sipariş yeniden aktarıldı: eski hazırlık artık yok. */
  forget(orderId: string): void {
    this.states.update(states => {
      const next = { ...states };
      delete next[orderId];
      return next;
    });
  }

  private set(state: OrderPreparation): void {
    this.states.update(states => ({ ...states, [state.order_id]: state }));
  }

  private schedule(): void {
    if (this.timer || !this.activeIds().length) return;
    this.timer = setTimeout(async () => {
      this.timer = null;
      try {
        await this.load(this.activeIds());
        this.errors = 0;
      } catch {
        // Kısa bağlantı kopması izlemeyi durdurmasın
        if (++this.errors < MAX_POLL_ERRORS) this.schedule();
      }
    }, POLL_MS);
  }
}
