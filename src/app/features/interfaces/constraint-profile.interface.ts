// ============================================
// Constraint Profile Interface (yeni)
// ============================================

/**
 * RelationConstraintProfile — algoritma kısıtları
 * Backend: logistics.models.RelationConstraintProfile
 */
export interface ConstraintProfile  {
  id:string;
  // ─── Bölüm 1 — temel tolerans ───
  company_relation?: string;
  size_tolerance_mm: number;
  depth_short_tolerance_mm: number;
  combination_tolerance_mm: number;
  min_fill_ratio: number;
  max_geometric_ratio: number;
  pallet_depth_margin_mm:number,
  pallet_width_margin_mm:number,
  // İstifleme (create_stacks) footprint toleransı — üstteki palet tabandan
  // her iki eksende (width, depth) en fazla bu kadar (mm) küçük olabilir.
  // Yön tek taraflı: üst asla tabandan büyük olamaz. 0 = kapalı.
  stack_footprint_tolerance_mm: number;
  // Küçük palet, üstü düz olan daha büyük paletin üstüne ancak ağırlığı
  // alttakinin bu yüzdesini aşmıyorsa konur. 0 = kapalı.
  small_top_max_weight_pct: number;
  // Tırın arkasında bilerek boş bırakılacak uzunluk (mm); raporlarda dolu sayılır. 0 = kapalı.
  rear_clearance_mm: number;
  // true ise her sevkiyatın toplam ağırlığı order.truck_weight_limit'i aşamaz.
  enforce_weight_limit: boolean;
  // ─── Bölüm 2 — simetrik tolerans ───
  check_depth_symmetric: boolean;
  depth_symmetric_tolerance_mm: number;
  check_width_symmetric: boolean;
  width_symmetric_tolerance_mm: number;

  // ─── Bölüm 2 — anchor + flat ───
  anchor_min_full_pallets: number;
  flat_product_height_threshold: number;
  side_product_ids: string[]; // UUID listesi
  enable_loose_remainder_packing?: boolean;
  // ─── UI uyarı (algoritma kullanmıyor) ───
  max_pallet_weight_kg: number | null;

  // ─── Gelecek özellikler (UI disabled, backend hazır) ───
  forbidden_pairs: string[][]; // [[uuid1, uuid2], ...]
  required_pairs: string[][];
  force_top_product_ids: string[];
  force_bottom_product_ids: string[];
  load_order_priorities: Record<string, number>; // {uuid: priority}
  zone_weight_limits: Array<{ x_limit_mm: number; max_kg: number; truck_ids?: string[] | null }>;

  // ─── Büyük paket yönelim kısıtı ───
  // threshold_mm ve üzeri büyük kenara sahip paketlerde döndürmeyi TEK
  // yönelime sabitler: "width" büyük kenarı tırın enine, "length" tırın
  // boyuna paralel yapar. null = kısıt yok, döndürme tamamen serbest.
  orientation_lock: { threshold_mm: number; align_to: 'width' | 'length' } | null;

  // ─── Ön bölge kuralları (zone_weight_limits'teki x_limit_mm mesafesi; tır filtresine bakılmaz) ───
  // no_rotation: ön bölgede kilide aykırı (döndürülmüş) yönelim yasak.
  // center_single: ön bölgede tek kalan palet tır eninde ortalanır.
  // proportional_weight: bölge sınırını kesen paletin yalnızca bölge içindeki kısmının ağırlığı sayılır.
  front_zone_rules: FrontZoneRules;
}

export interface FrontZoneRules {
  no_rotation?: boolean;
  center_single?: boolean;
  proportional_weight?: boolean;
}

/**
 * Default değerler — backend ile birebir aynı olmalı
 */
export function createDefaultConstraintProfile(): ConstraintProfile {
  return {
    id:'',
    size_tolerance_mm: 1.0,
    depth_short_tolerance_mm: 200.0,
    combination_tolerance_mm: 0.0,
    min_fill_ratio: 0.0,
    pallet_depth_margin_mm:0.0,
    pallet_width_margin_mm:0.0,
    stack_footprint_tolerance_mm: 0.0,
    small_top_max_weight_pct: 0.0,
    rear_clearance_mm: 0.0,
    enforce_weight_limit: false,
    max_geometric_ratio: 2.0,
    check_depth_symmetric: false,
    depth_symmetric_tolerance_mm: 200.0,
    check_width_symmetric: false,
    width_symmetric_tolerance_mm: 100.0,
    anchor_min_full_pallets: 1,
    flat_product_height_threshold: 40.0,
    enable_loose_remainder_packing: false,
    side_product_ids: [],
    max_pallet_weight_kg: null,
    forbidden_pairs: [],
    required_pairs: [],
    force_top_product_ids: [],
    force_bottom_product_ids: [],
    load_order_priorities: {},
    zone_weight_limits: [],
    orientation_lock: null,
    front_zone_rules: {},
  };
}
