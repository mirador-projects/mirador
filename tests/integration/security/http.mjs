// SEC-06..SEC-09 integration scenarios; see the _http-*.mjs modules for details.
import { runSec06 } from './_http-06.mjs';
import { runSec07 } from './_http-07.mjs';
import { runSec08 } from './_http-08.mjs';
import { runSec09 } from './_http-09.mjs';
import { runSec11 } from './_http-11.mjs';

export const features = [
  {
    id: 'SEC-06',
    title: 'HTML/XHTML 顶层、源码、下载与同源交付',
    async run(t, ctx) {
      await runSec06(t, ctx);
    },
  },
  {
    id: 'SEC-07',
    title: '子资源 MIME、SVG sandbox 与安全响应头',
    async run(t, ctx) {
      await runSec07(t, ctx);
    },
  },
  {
    id: 'SEC-08',
    title: '路由方法、错误页、状态码、缓存与压缩',
    async run(t, ctx) {
      await runSec08(t, ctx);
    },
  },
  {
    id: 'SEC-09',
    title: 'TLS 服务、Secure Cookie 与同端口 308',
    ignoreCertificateErrors: true,
    async run(t, ctx) {
      await runSec09(t, ctx);
    },
  },
  {
    id: 'SEC-11',
    title: '连接保护与重任务并发',
    async run(t, ctx) {
      await runSec11(t, ctx);
    },
  },
];
