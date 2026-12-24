import { Base } from '@core/interfaces/base.interface';
import { Pallet } from './pallet.interface';
import { PackageDetailReadDto, PackageDetailWriteDto } from './package-detail.interface';

/** Alttan üste basamak [x0, y0, x1, y1, üst]; hepsi 0..1 (x: palet eni, y: palet boyu). */
export type PalletShapeStep = [number, number, number, number, number];

/**
 * Dikey (ayakta) palet: `axis` ürünlerin yan yana dizildiği palet kenarı (x: en, y: boy),
 * `tiers` alttan üste sıralar. Dilim: [adet, kalınlık oranı, boy oranı, yükseklik (mm)].
 */
export interface StandingShape {
  axis: 'x' | 'y';
  tiers: [number, number, number, number][][];
}

/** Paletin kaba şekli; boş liste → düz kutu. */
export type PalletShape = PalletShapeStep[] | StandingShape;

export interface PackageReadDto extends Base {
  pallet: Pallet;
  order_id: string;
  name: number;
  is_remaining: boolean;
  alignment: string;
  height: number;
  // Backend'de hesaplanıp geliyor (Package modelinde kalıcı alan değil) —
  // bkz. PackageReadSerializer.get_weight(). Result Step'in orderResult/
  // deletedPackages state'indeki height/weight senkronizasyonu bunu okur.
  weight: number;
  // 3D'deki kaba şekil: karışık palet kademeli, dikey palet ayakta çizilir
  shape?: PalletShape;
  priority: number | null;
  package_details: PackageDetailReadDto[];
}

export interface PackageWriteDto extends Base {
  pallet_id: string;
  order_id: string;
  name: number;
  is_remaining: boolean;
  alignment: string;
  height: number;
  priority: number | null;
  package_details: PackageDetailWriteDto[];
}
