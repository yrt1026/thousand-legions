import type { Gear } from './types';

/** 分节读数，保留跨节的零；只省略整串开头「一十」的一。 */
export function gearTier(material: number): string {
  const digits = '零一二三四五六七八九';
  const groups = ['', '万', '亿', '万亿', '京'];
  const sectionText = (part: number) => {
    let section = '';
    for (let p = 3; p >= 0; p--) {
      const digit = Math.floor(part / 10 ** p) % 10;
      if (digit) section += digits[digit] + ['', '十', '百', '千'][p];
      else if (section && !section.endsWith('零')) section += '零';
    }
    return section.replace(/零$/, '');
  };
  if (!Number.isSafeInteger(material) || material < 1) return `${material}阶`;
  const parts: number[] = [];
  for (; material; material = Math.floor(material / 10000)) parts.push(material % 10000);
  let text = '';
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (!part) continue;
    if (text && (part < 1000 || parts.slice(i + 1, parts.length - 1).some(n => n))) text += '零';
    text += sectionText(part) + groups[i];
  }
  return text.replace(/^一十/, '十') + '阶';
}

export function gearName(item: Gear): string {
  return gearTier(item.material) + item.name;
}
