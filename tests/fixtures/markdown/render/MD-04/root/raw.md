# 裸 HTML 文档

<div class="raw-box">裸块 <b>bold</b></div>

a <b>内联</b> c 与 <script>window.__raw=1</script>

<img src="img.png" alt="裸图"><img src="javascript:alert(1)" alt="裸脚本图" onerror="window.__onerror=1">

<a href="javascript:alert(1)" id="raw-js-link">裸脚本链接</a>

<table id="raw-table"><tr><td>裸表</td></tr></table>

<iframe src="https://example.com/frame" id="raw-frame"></iframe>

<h2 id="custom-raw">已有 id 的标题</h2>

`<script>code</script>` 与

```html
<script>fence</script>
```
