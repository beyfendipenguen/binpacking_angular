// Backend: orders/services/preparation_service.py

export type PreparationStatus = 'queued' | 'running' | 'done' | 'failed';
export type PreparationStep = 'packages' | 'truck' | 'suggestions' | 'reports';

export interface OrderPreparation {
  order_id: string;
  order_name: string;
  status: PreparationStatus;
  step: PreparationStep | null;
  error: string;
  /** Tıra sığmayan palet sayısı */
  unplaced: number;
  trucks: number;
  suggestions: number;
}

export interface PreparedPallet {
  id: string;
  number: number;
  size: string;
  height_mm: number;
  weight_kg: number;
  fill_pct: number;
  /** null: tıra sığmadı */
  truck: number | null;
  items: { count: number; label: string; size: string }[];
}

export interface PreparedOrder {
  order_id: string;
  order_name: string;
  customer: string;
  truck_name: string;
  weight_limit_kg: number;
  /** En az dolu önce */
  pallets: PreparedPallet[];
}
