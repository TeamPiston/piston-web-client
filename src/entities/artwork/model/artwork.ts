export interface Artwork {
  id: string;
  title: string;
  author: string;
  stlUrl: string;
  /** 서버가 만든 미리보기 이미지. 없는 작품도 있다. */
  thumbnailUrl?: string;
}

export interface FilamentColor {
  name: string;
  value: string;
}

export interface ArtworkDetail extends Artwork {
  description: string;
  filamentColors: FilamentColor[];
  filamentUsage: {
    length: string;
    weight: string;
  };
  estimatedPrintTime: string;
}