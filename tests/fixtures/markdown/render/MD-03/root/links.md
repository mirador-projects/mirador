# 链接与图片

## 相对与根相对

[同级](sub/b.md) [上级][up] [根相对](/abs/a.md) [根目录][rootdir] [中文](中文目录/说明.md)

## 编码

[空格][space] [百分号][percent20] [井号](a%23b.md) [问号][qmark] [字面百分号][percent] [加号][plus] [中文字面](中文.png)

## 查询与锚点

[查询](doc.md?raw=1#L10) [编码查询](doc.md?q=a%20b) [加号查询](doc.md?q=a+b) [锚点](#锚) [仅查询](?raw=1) [仅下载](?download=1#L2)

## 外链与协议

[外部](https://example.com/a) [邮件](mailto:a@example.com) [电话][tel] [ftp][ftp] [自定义][custom] [协议相对](//cdn.example/x) [空]() [空格][angle] [非法空格](a b.md)

![图](img/a.png) ![空格图][space] ![根图](/img/a.png)

[up]: ../img/a.png
[rootdir]: img/x.png
[space]: my%20file.png
[percent20]: my%2520file.png
[qmark]: a%3Fb.md
[percent]: 100%25.png
[plus]: a%2Bb.png
[tel]: tel:+123
[ftp]: ftp://example.com/f
[custom]: custom+scheme:x
[angle]: <a b.md>
