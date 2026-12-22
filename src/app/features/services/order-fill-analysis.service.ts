// features/services/order-fill-analysis.service.ts
import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { GenericCrudService } from '@core/services/generic-crud.service';
import { OrderFillAnalysis } from '@features/interfaces/order-fill-analysis.interface';

@Injectable({
  providedIn: 'root'
})
export class OrderFillAnalysisService extends GenericCrudService<OrderFillAnalysis> {
  constructor(http: HttpClient) {
    // orders/urls.py → router.register("order-fill-analyses", OrderFillAnalysisViewSet)
    super(http, 'orders/order-fill-analyses');
  }

  /** Analizi (yeniden) çalıştırır ve YENİ kaydı döner. */
  analyze(orderId: string): Observable<OrderFillAnalysis> {
    this.ensureApiUrl();
    return this.http.post<OrderFillAnalysis>(`${this.apiUrl}${orderId}/analyze/`, {});
  }

  /**
   * Önerileri (tır başına en fazla bir) siparişe uygular; sipariş analizden
   * sonra değiştiyse 409. revise: sipariş yeni Rev numarası alsın.
   */
  apply(orderId: string, analysisId: string, suggestionIds: string[], revise: boolean): Observable<unknown> {
    this.ensureApiUrl();
    return this.http.post(
      `${this.apiUrl}${orderId}/apply/`, { analysis_id: analysisId, suggestion_ids: suggestionIds, revise });
  }

  /** Uygulanan öneriyi geri alır. force: sonradan yapılan değişiklikler de silinsin. */
  undo(orderId: string, analysisId: string, force: boolean): Observable<unknown> {
    this.ensureApiUrl();
    return this.http.post(`${this.apiUrl}${orderId}/undo/`, { analysis_id: analysisId, force });
  }

  /** Siparişin şu anki haline ait son analiz; yoksa ya da eskidiyse null. */
  getLatest(orderId: string): Observable<OrderFillAnalysis | null> {
    this.ensureApiUrl();
    return this.http.get<OrderFillAnalysis | null>(`${this.apiUrl}${orderId}/latest/`);
  }
}
