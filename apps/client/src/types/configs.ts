export type KeyRow = {
  id: string;
  key_identifier: string;
  mode: 'pair' | 'separate';
  keys_pair_id: number | null;
  contabil_key_id: number | null;
  fiscal_key_id: number | null;
  ordem?: number;
};
