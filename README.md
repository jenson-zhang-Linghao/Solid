# Solid Workbench

**[Try the live demo](https://jenson-zhang-linghao.github.io/Solid/)** · [简体中文](./README.zh-CN.md) · [Release history](./CHANGELOG.zh-CN.md)

Solid is a browser-based parametric CAD workbench for mechanical parts, assemblies, and engineering drawings. It uses WebGPU with a WebGL 2 fallback, Manifold for solid modeling, and OpenCascade for STEP exchange and precise geometry.

![Solid Workbench showing a recessed-hole enclosure, feature controls, and a WebGPU viewport](./docs/screenshots/part-modeling.png)

## Try it in your browser

Open the [live demo](https://jenson-zhang-linghao.github.io/Solid/) in desktop Chrome. The interface uses Simplified Chinese. The menu labels below let you follow along.

1. **Edit a part.** Open **File → Recessed-hole enclosure sample** (`文件 → 柱形沉孔电器盒示例`). Double-click `四角沉孔柱` in the feature tree and change a hole dimension. Download the editable JSON or export STEP from `导出`.
2. **Assemble parts.** Open the [assembly workspace](https://jenson-zhang-linghao.github.io/Solid/#assembly), then select `支座与轴套示例`. Try interference checking (`干涉检查`) or open the bill of materials (`物料清单`).
3. **Make a drawing.** In the sample assembly, open `装配工程图`, add a sheet with `添加图页`, then export the PDF with `导出整套 PDF`.

The hosted demo saves work in your browser. Export JSON to keep an editable copy. Cloud projects, team revisions, and conversion of native SolidWorks files use a self-hosted service or a Windows desktop bridge.

| Assembly workspace | Engineering drawing |
| --- | --- |
| ![An assembled fixture with the component tree and mates](./docs/screenshots/assembly-workspace.png) | ![An assembly drawing with orthographic views and dimension controls](./docs/screenshots/engineering-drawing.png) |

## What it does

- **Part modeling** — constrained sketches, parametric features, configurations, and repairable face and edge references.
- **Assemblies and drawings** — nested assemblies, mates, interference checks, hierarchical BOMs, and associative multi-sheet PDF drawings.
- **Manufacturing and exchange** — STEP import and export, sheet-metal unfolding and DXF, weldment cut lists, and STL meshes.
- **Team projects** — cloud revisions, member permissions, revocable sharing, and conflict recovery with the self-hosted Node.js and SQLite service.

## Run locally

Use Node.js 24 or newer.

```sh
npm ci
npm run dev
```

Open the localhost URL printed by Vite. Run `npm test` for the unit suite, `npm run build` for the production build, and `npm start` to serve that build. Follow the [deployment and recovery guide](./docs/v0.94.md) to configure HTTPS and persistent storage.

## Release status

**v0.97.0 is a release candidate.** The browser acceptance records cover macOS Chrome with WebGPU and WebGL 2. Windows and Linux browser acceptance and testing with native SolidWorks files on licensed Windows installations are tracked separately.

[Release candidate and v1.0 blockers](./docs/v0.97.md) · [Roadmap](./docs/roadmap.md) · [Sample projects and exchange files](./examples/) · [Third-party components](./THIRD_PARTY.md)
