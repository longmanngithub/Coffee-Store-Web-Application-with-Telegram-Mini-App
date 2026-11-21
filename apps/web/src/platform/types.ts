export type PlatformKind = 'web' | 'telegram';
export type AppearanceScheme = 'light' | 'dark';

export interface SafeAreaInsets {
  top: number;
  bottom: number;
  left: number;
  right: number;
  contentTop?: number;
  contentBottom?: number;
  sysTop?: number;
  sysBottom?: number;
}

export interface PlatformAdapter {
  readonly kind: PlatformKind;
  readonly initData: string;
  ready(): void;
  getColorScheme(): AppearanceScheme;
  subscribeColorScheme(callback: (scheme: AppearanceScheme) => void): () => void;
  syncChromeColors(backgroundHex: string): void;
  getSafeAreaInsets(): SafeAreaInsets;
  subscribeSafeArea(callback: (insets: SafeAreaInsets) => void): () => void;
  setBackButton(visible: boolean, onClick?: () => void): () => void;
  openExternalLink(url: string): void;
  requestWriteAccess(): Promise<boolean>;
  requestContact(): Promise<{ shared: boolean; phoneNumber?: string }>;
  triggerHaptic(type: 'light' | 'success' | 'error'): void;
}
