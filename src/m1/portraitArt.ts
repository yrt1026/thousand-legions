import crops from './portraitCrops.json';

// 原图按宽 300 等比缩放后的眼位与正方形边长；离线头像与画布回退共用。
const eyes: Record<string, number[]> = crops;
export const faceCrop = (key:string) => eyes[key] ?? [150,120,158];

// 只导入 URL，不预加载整套原画。文件名使用原库画像键，不能按模板编号拼接。
const portraits = import.meta.glob<string>('./art/generals/gen_*.webp', {eager:true, query:'?url', import:'default'});
const faces = import.meta.glob<string>('./art/generals/faces/gen_*.webp', {eager:true, query:'?url&no-inline', import:'default'});
export const portraitUrl = (key:string):string | undefined => portraits[`./art/generals/${key}.webp`];
export const faceUrl = (key:string):string | undefined => faces[`./art/generals/faces/${key}.webp`];
