// ARC-01..ARC-06: archive virtual directories, nesting, budgets, links,
// encryption and folder packaging. Real binary, real HTTP, real Chrome.
import { arc01 } from './_browse-01.mjs';
import { arc02 } from './_browse-02.mjs';
import { arc03 } from './_browse-03.mjs';
import { arc04 } from './_browse-04.mjs';
import { arc05 } from './_browse-05.mjs';
import { arc06 } from './_browse-06.mjs';

export const features = [
  {
    id: 'ARC-01',
    title: '格式识别、虚拟路径、目录与下载',
    browser: true,
    run: arc01,
  },
  {
    id: 'ARC-02',
    title: '嵌套深度、惰性展开与页面提示',
    browser: true,
    run: arc02,
  },
  {
    id: 'ARC-03',
    title: '安全、预算、解压缓存与错误分类',
    browser: false,
    run: arc03,
  },
  {
    id: 'ARC-04',
    title: '链接、特殊条目与根内边界',
    browser: true,
    run: arc04,
  },
  {
    id: 'ARC-05',
    title: '加密压缩包、密码弹窗与解锁会话',
    browser: true,
    run: arc05,
  },
  {
    id: 'ARC-06',
    title: '压缩包内预览、导航/搜索边界与文件夹打包',
    browser: true,
    run: arc06,
  },
];
