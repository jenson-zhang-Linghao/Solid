# Solid 工作台

**[打开在线 Demo](https://jenson-zhang-linghao.github.io/Solid/?lang=zh-CN)** · [English](./README.md) · [版本记录](./CHANGELOG.zh-CN.md)

Solid 是面向机械设计的浏览器参数化 CAD 工作台，支持零件、装配体和工程图。视口优先使用 WebGPU，也可使用 WebGL 2。Manifold 负责实体建模，OpenCascade 负责 STEP 交换和精确几何处理。

![Solid 工作台中的沉孔电器盒、特征参数和 WebGPU 视口](./docs/screenshots/part-modeling.png)

## 在线体验

用桌面 Chrome 打开 [在线 Demo](https://jenson-zhang-linghao.github.io/Solid/?lang=zh-CN)。工作台顶栏可以在 **简体中文** 与 **English** 之间切换，浏览器会记住选择。

1. **编辑零件。** 选择 **文件 → 柱形沉孔电器盒示例**，双击特征树中的 **四角沉孔柱** 修改孔尺寸。可下载保留参数的工程 JSON，或从 **导出** 菜单生成 STEP。
2. **检查装配。** 打开 [装配工作台](https://jenson-zhang-linghao.github.io/Solid/?lang=zh-CN#assembly)，点击 **支座与轴套示例**，体验 **干涉检查** 和 **物料清单**。
3. **生成图纸。** 在装配样件中打开 **装配工程图**，点击 **添加图页**，再选择 **导出整套 PDF**。

在线 Demo 将工程保存到当前浏览器。导出 JSON 可以留存可编辑的工程副本。云端工程、团队修订和原生 SolidWorks 文件转换依赖自托管服务或 Windows 桌面桥接器。

| 装配工作台 | 装配工程图 |
| --- | --- |
| ![带装配结构树和配合的支座与轴套](./docs/screenshots/assembly-workspace.png) | ![带正投影视图与尺寸设置的装配工程图](./docs/screenshots/engineering-drawing.png) |

## 主要功能

- **零件建模**：约束草图、参数化特征、配置、面和边的引用修复。
- **装配与出图**：嵌套装配、配合、干涉检查、分层 BOM 和关联多页 PDF 工程图。
- **制造与交换**：STEP 导入导出、钣金展开与 DXF、焊件切割清单、STL 网格。
- **团队工程**：通过自托管 Node.js 和 SQLite 服务保存云端修订、管理权限、撤销分享并恢复冲突副本。

## 本地运行

使用 Node.js 24 或更高版本。

```sh
npm ci
npm run dev
```

打开 Vite 在终端显示的 localhost 地址。执行 `npm test` 运行单元测试，执行 `npm run build` 生成生产构建，再用 `npm start` 启动。HTTPS 和持久化存储配置见[部署与恢复手册](./docs/v0.94.md)。

## 发布范围

**v0.97.0 为发布候选版。** 浏览器验收已覆盖 macOS Chrome 的 WebGPU 和 WebGL 2。Windows、Linux 浏览器及有许可证的 Windows SolidWorks 实机验收继续单独跟踪。

[候选版与 v1.0 上线阻塞项](./docs/v0.97.md) · [路线图](./docs/roadmap.md) · [样件与交换文件](./examples/) · [第三方组件](./THIRD_PARTY.md)
