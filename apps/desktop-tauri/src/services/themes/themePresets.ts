/**
 * 内置主题预设：定义强调色、背景素材与各自默认外观。
 * 默认外观来自 preset/*.json（主题页调好的外观配置），切换预设时整体套用；
 * 中性底色仍由 ui/utils/color 按 accent 派生，不手工维护配色。
 */
import type { Appearance } from './appearance';
import floraArt from '../../../../extension/public/wuwa/fuluoluo_bg.png';
import floraMascot from '../../../../extension/public/wuwa/fuluoluo_title.png';
import avaArt from '../../../../extension/public/assets/ava_1.png';
import avaMascot from '../../../../extension/public/assets/ava_0.png';
import dianaArt from '../../../../extension/public/assets/diana_2.png';
import dianaMascot from '../../../../extension/public/assets/diana_1.png';
import bellaArt from '../../../../extension/public/assets/bella_2.png';
import bellaMascot from '../../../../extension/public/assets/bella_1.png';
import eileenArt from '../../../../extension/public/assets/eileen_2.png';
import eileenMascot from '../../../../extension/public/assets/eileen_1.png';
import togetherArt from '../../../../extension/public/assets/all_3.png';
import togetherMascot from '../../../../extension/public/assets/all_1.png';
import floraDefaults from './preset/弗洛洛.json';
import avaDefaults from './preset/向晚.json';
import dianaDefaults from './preset/嘉然.json';
import bellaDefaults from './preset/贝拉.json';
import eileenDefaults from './preset/乃琳.json';
import togetherDefaults from './preset/一起.json';
import transparentDefaults from './preset/透明.json';

/** JSON 是主题页导出的外观配置；其中 preset/mode 在应用时由当前选择覆盖。 */
const fromJson = (value: unknown) => value as Partial<Appearance>;

export const themePresets = [
  {
    id: 'together',
    name: '一起的日常',
    caption: 'A-SOUL · 奶油金',
    accent: '#a47b37',
    art: togetherArt,
    mascot: togetherMascot,
    defaults: fromJson(togetherDefaults),
  },
  {
    id: 'ava',
    name: '晚风来信',
    caption: '向晚 · 雾紫',
    accent: '#7367ba',
    art: avaArt,
    mascot: avaMascot,
    defaults: fromJson(avaDefaults),
  },
  {
    id: 'diana',
    name: '草莓奶霜',
    caption: '嘉然 · 轻盈樱粉',
    accent: '#b75f7c',
    art: dianaArt,
    mascot: dianaMascot,
    defaults: fromJson(dianaDefaults),
  },
  {
    id: 'bella',
    name: '落日序曲',
    caption: '贝拉 · 暖珊瑚',
    accent: '#ba6959',
    art: bellaArt,
    mascot: bellaMascot,
    defaults: fromJson(bellaDefaults),
  },
  {
    id: 'eileen',
    name: '月色电台',
    caption: '乃琳 · 静谧蓝',
    accent: '#586a98',
    art: eileenArt,
    mascot: eileenMascot,
    defaults: fromJson(eileenDefaults),
  },
  {
    id: 'flora',
    name: '花间来信',
    caption: '芙洛洛 · 柔和青绿',
    accent: '#34796b',
    art: floraArt,
    mascot: floraMascot,
    defaults: fromJson(floraDefaults),
  },

  {
    id: 'transparent',
    name: '透明',
    caption: '跟随桌面 · 整窗透出',
    accent: '#4271bd',
    art: '',
    mascot: '',
    defaults: fromJson(transparentDefaults),
  },
  {
    id: 'paper',
    name: '纯净留白',
    caption: '无图片 · 专注收藏',
    accent: '#4a655b',
    art: '',
    mascot: '',
  },
];
