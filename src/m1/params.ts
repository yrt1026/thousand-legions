/** 调试方案与各域参数表的共享数据契约。 */
export type Values = Record<string, number>;
export type Param = {
  key: string;
  label: string;
  group: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  when: string;
  integer?: boolean;
  sum?: string;
  /** 相对抽取权重；整组至少一项为正，不要求合计为 100。 */
  weightGroup?: string;
  pair?: string;
};
