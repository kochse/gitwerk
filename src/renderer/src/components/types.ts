export type FileKey =
  | { kind: 'working'; staged: boolean; path: string }
  | { kind: 'commit'; hash: string; path: string }
  | { kind: 'range'; from: string; to: string; path: string }
