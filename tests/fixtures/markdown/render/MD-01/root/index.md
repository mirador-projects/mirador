---
title: Markdown Core Fixture
tags: [core, commonmark]
---

# 核心语义夹具

## 强调与分隔符

**粗体** *斜体* ***粗斜*** ~~删除~~ `code **not** bold`

中文*强调*中文 与 a__b__c 与 中文__粗__中文 与 2*3*4

**a****b** 与 **a*

\*不是斜体\* 和 \`不是代码\` 和 &copy; &amp; &#65;

![**粗体**](img.png) 与 ![a&amp;b](img.png) 与 ![a<b>c](img.png)

`a**b**c` 与 `a*b*c` 与 `\*转义\*`

## 列表

- tight a
- tight b

紧列表后的段落。

- loose a

- loose b

松列表后的段落。

4. four
5. five

有序列表后的段落。

1. one
2. two

重新计数后的段落。

- 外层
  - 内层
    1. 有序

嵌套列表后的段落。

- [x] 完成
- [ ] 待办

## 引用

> 一层
> > 二层

> 引用末尾段落

## 标题与分隔

Setext 一级
===

Setext 二级
---

---

***

___

## 代码

```python
def greet(name):
    return f"hi {name}"
```

```text
plain fence
```

```
no language
```

```unknownlang
x = 1
```

~~~js
const tilde = 1;
~~~

    indented code

```html
<script>alert(1)</script>
```

## 表格

| Left | Center | Right | Plain |
|:-----|:------:|------:|-------|
| a | b | 1 | 2 |
