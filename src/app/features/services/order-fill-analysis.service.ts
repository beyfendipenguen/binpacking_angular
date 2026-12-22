// features/services/order-fill-analysis.service.ts
import { Injectable } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { Observable } from 'rxjs';
import { SKIP_LOADING } from '@app/shared/loading/skip-loading.token';
import { GenericCrudService } from '@core/services/generic-crud.service';
import { FillAnalysisMetrics, FillSelectionRow, OrderFillAnalysis } from '@features/interfaces/order-fill-analysis.interface';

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
   * selection: tek önerinin sadece seçilen satırları; birlikte sığmıyorsa 422.
   */
  apply(
    orderId: string, analysisId: string, suggestionIds: string[], revise: boolean, selection?: FillSelectionRow[]
  ): Observable<unknown> {
    this.ensureApiUrl();
    return this.http.post(`${this.apiUrl}${orderId}/apply/`, {
      analysis_id: analysisId, suggestion_ids: suggestionIds, revise, ...(selection && { selection }),
    });
  }

  /** Seçilen satırlar uygulansa oluşacak ölçüler; kaydetmez. Olmuyorsa 422. */
  preview(
    orderId: string, analysisId: string, suggestionId: string, selection: FillSelectionRow[]
  ): Observable<FillAnalysisMetrics> {
    this.ensureApiUrl();
    return this.http.post<FillAnalysisMetrics>(
      `${this.apiUrl}${orderId}/preview/`,
      { analysis_id: analysisId, suggestion_id: suggestionId, selection },
      { context: new HttpContext().set(SKIP_LOADING, true) });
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
