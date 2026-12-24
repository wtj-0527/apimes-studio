# APIMes 桌宠

## 墨墨 Momo

美术来源为自有 Bot 头像 `src/shared/bot-mascots/A1.svg` 和以该头像生成的 A 版五姿势预览。预览仅用作造型参考。`momo.py` 手工绘制 SVG 分层母版，头部、耳机、项圈、尾巴、四肢、键盘和标志各自定位。左跑镜像右跑，耳机两侧对称，吊坠没有文字。渲染按三倍分辨率采样，再缩小、量化透明度并编码 WebP。

在仓库根目录用临时 Python 环境重建。只需要 Python 3.12、Pillow 13.0.0 和 resvg-py 0.5.0，产品运行无需 Python。

```sh
uv run --no-project --python 3.12 --with pillow==13.0.0 --with resvg-py==0.5.0 python docs/apimes/pets/momo.py
```

产物为 `resources/apimes-pets/apimes-momo.webp`。布局和播放时间见 `src/shared/pets/codex-pet-sprite-defaults.ts`。每格 192 × 208，8 列 9 行，行末空格透明。依次为空闲、右跑、左跑、招手、跳跃、出错、等待、工作、完成，共 57 帧。修改后按帧裁切，检查浅底和深底上的脚底、耳尖、举爪和标志，尤其检查 120 像素高时的轮廓。

空闲时悬停招手、按住跳跃，水平拖动按方向跑。等待、未读故障、工作、未读完成依次优先于空闲。故障沿用主智能体判定和已读时间。减少动态效果时暂停动画并保留对应姿势。

## Lumi 和 Hexo

旧版 `generate-apimes-pets.py` 暂时只生成这两个仍在使用的资源。
