export type SupportedFilterTypes = 'gaussianBlur' | 'colorContrast' | 'colorHueRotate' | 'colorInvert' | 'colorSaturate' | 'CISepiaTone';

export type Filter = {
  name: string;
  // 只改显示用：name 原样写进包里不动，界面显示用 displayName
  displayName?: string;
  type: SupportedFilterTypes;
  value: number;
  enabled?: boolean;
  valueLabel?: string;
};

export const supportedFilters: Record<SupportedFilterTypes, Filter> = {
  gaussianBlur: {
    name: 'Gaussian Blur',
    displayName: '高斯模糊',
    type: 'gaussianBlur',
    enabled: true,
    value: 10,
    valueLabel: '半径',
  },
  colorContrast: {
    name: 'Contrast',
    displayName: '对比度',
    type: 'colorContrast',
    value: 1,
    valueLabel: '数量',
    enabled: true,
  },
  colorHueRotate: {
    name: 'Hue Rotate',
    displayName: '色相旋转',
    type: 'colorHueRotate',
    value: 0,
    valueLabel: '角度',
    enabled: true,
  },
  colorInvert: {
    name: 'Invert',
    displayName: '反色',
    type: 'colorInvert',
    value: 0,
    enabled: true,
  },
  colorSaturate: {
    name: 'Saturate',
    displayName: '饱和度',
    type: 'colorSaturate',
    value: 0,
    valueLabel: '数量',
    enabled: true,
  },
  CISepiaTone: {
    name: 'Sepia',
    displayName: '棕褐色',
    type: 'CISepiaTone',
    value: 1,
    valueLabel: '强度',
    enabled: true,
  },
};
