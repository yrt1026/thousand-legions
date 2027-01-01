import type { Roster } from './roster';

// 模板编号不含 #；首位沿用模板编号，后续只在个体编号上追加序号。
export function templateId(id: string): string {
  return id.split('#', 1)[0];
}

export function instanceId(template: string, serial: number): string {
  return serial === 1 ? template : `${template}#${serial}`;
}

export function instanceName(roster: Roster, id: string): string {
  const [template, serial = '1'] = id.split('#');
  return `${roster[template].name} #${serial}`;
}
