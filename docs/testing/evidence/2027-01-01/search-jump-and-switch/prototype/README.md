# 原型归档说明

- `scope-switch-stability/`：已批准并按此实现（标签鼠标按下不抢焦点、加载态保持面板高度）；修前/修后 GIF 与实测数据见该目录 README/prototype-check.json。
- `long-line-jump/`：已批准**方向**（保留软换行、跳转定位到命中、局部高亮），但当时原型为保守版（只对 >4096 字符行、短行不变）；用户随后选择**统一命中范围模型**——最终实现为所有内容命中带行内范围、短行也标黄，见 [`../../final/README.md`](../final/README.md)。
