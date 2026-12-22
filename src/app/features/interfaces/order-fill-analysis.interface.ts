// Backend: orders/services/fill_analysis/service.py (OrderFillAnalysis.result)

export type FillSuggestionKind =
  | 'relayout'      // hiçbir şey değişmez, tır yeniden dizilince hepsi sığıyor
  | 'redistribute'  // adet değişmez, bir palet diğerlerine dağılır
  | 'reduce'        // paletten eksilt
  | 'remove'        // palet çıkar
  | 'drop_truck'    // az dolu son tırı çıkar
  | 'fill_truck'    // hepsi bir arada: tırı doldur
  | 'complete'      // yarım paleti tamamla
  | 'add'           // yeni tam palet ekle
  | 'swap';         // çıkar + yerine ekle

export interface FillAnalysisProduct {
  name: string;
  barcode: string;
  type_name: string;
  width_mm: number;
  depth_mm: number;
  height_mm: number;
  /** false: bu siparişte yok, müşteri daha önce almış */
  in_order: boolean;
}

export interface FillSuggestionChange {
  op: 'remove_pallet' | 'change_pallet' | 'add_pallet';
  package_number: number | null;
  pallet: { width_mm: number; depth_mm: number };
  /** change_pallet'te eksi adet = çıkarılan */
  items: { product_id: string; count: number }[];
  /** add_pallet: aynı paletten kaç tane */
  pallets?: number;
  /** add_pallet: seçilebilecek en küçük adet (çift paletlerde 2) */
  step?: number;
  /** Birlikte seçilmesi gereken satırlar (9+9 çiftleri) */
  linked: number[];
  fill_before_pct?: number;
  fill_after_pct?: number;
}

export interface FillAnalysisMetrics {
  pallets: number;
  unplaced: number;
  weight_kg: number;
  weight_pct: number;
  volume_pct: number;
  length_used_mm: number;
  length_used_pct: number;
  free_length_mm: number;
  /** Tonaj doldu ya da taban boydan boya kaplı */
  full: boolean;
}

export interface FillSuggestion {
  id: string;
  shipment: number;
  kind: FillSuggestionKind;
  /** Tonaj % + hacim % artışı */
  gain: number;
  changes: FillSuggestionChange[];
  before: FillAnalysisMetrics;
  after: FillAnalysisMetrics;
  has_new_product: boolean;
  /** Satırları tek tek seçilebilir mi (ürün taşıma önerileri bölünemez) */
  selectable: boolean;
}

export interface FillAnalysisResult {
  weight_limit_kg: number;
  weight_limit_suspicious: boolean;
  shipments: { shipment: number; current: FillAnalysisMetrics; overweight: boolean }[];
  products: Record<string, FillAnalysisProduct>;
  suggestions: FillSuggestion[];
  /** "Hepsini uygula": tır başına bir öneri id'si */
  apply_all: string[];
}

/** Önerinin seçilen satırı; count sadece "yeni palet" satırında 1'den büyük olabilir */
export interface FillSelectionRow {
  index: number;
  count: number;
}

/** Geri alınabilecek son uygulama (veritabanında durur, oturuma bağlı değil) */
export interface FillAnalysisUndo {
  analysis_id: string;
  applied_at: string;
  /** Art arda uygulanmış, geri alınabilir öneri sayısı */
  count: number;
  /** Uygulamadan sonra sipariş değişti: geri alma o değişiklikleri de siler */
  changed_since: boolean;
}

export interface OrderFillAnalysis {
  id: string;
  order: string;
  shipment_number: number;
  has_suggestions: boolean;
  result: FillAnalysisResult;
  undo: FillAnalysisUndo | null;
  created_at: string;
  updated_at: string;
}
