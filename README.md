# Solid Workbench

**[Try the live demo in English](https://jenson-zhang-linghao.github.io/Solid/?lang=en)** · [简体中文](./README.zh-CN.md) · [Release history](./CHANGELOG.zh-CN.md)

Solid is a browser-based parametric CAD workbench for mechanical parts, assemblies, and engineering drawings. It uses WebGPU with a WebGL 2 fallback, Manifold for solid modeling, and OpenCascade for STEP exchange and precise geometry.

![Solid Workbench in English showing a recessed-hole enclosure and its editable dimensions](./docs/screenshots/part-modeling-en.png)

## Try it in your browser

Open the [live demo](https://jenson-zhang-linghao.github.io/Solid/?lang=en) in desktop Chrome. Use the language selector in the top bar to switch between **English** and **简体中文** while you work. The browser remembers your choice. The English interface includes built-in example names, feature and reference labels, material presets, and validation messages.

1. **Edit a part.** Open **File → Recessed-hole enclosure example**. Double-click **Four corner counterbore bosses** in the design tree and change a hole dimension. Use **Export** to download the editable project JSON or generate STEP.
2. **Assemble parts.** Open the [assembly workspace](https://jenson-zhang-linghao.github.io/Solid/?lang=en#assembly) and select **Fixture and bushing example**. Try **Interference check** or open the **Bill of materials**.
3. **Make a drawing.** In the example assembly, open **Assembly drawings**, choose **Add sheet**, then **Export all sheets as PDF**. The drawings use English view labels when English is selected.

The hosted demo saves work in your browser. Export JSON to keep an editable copy. Cloud projects, team revisions, and conversion of native SolidWorks files use a self-hosted service or a Windows desktop bridge.

In English mode, **Backup and recovery** and the SolidWorks exchange package importer are available in the hosted demo. A self-hosted installation also displays cloud roles, revision comparisons, and retry messages in English. The importer displays the names and dimension text from the original SolidWorks document.

| Assembly workspace | Engineering drawing |
| --- | --- |
| ![An assembled fixture with its English component tree and mates](./docs/screenshots/assembly-workspace-en.png) | ![An assembly drawing with English view labels and dimension controls](./docs/screenshots/engineering-drawing-en.png) |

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

Open the localhost URL printed by Vite. Run `npm test` for the unit suite, `npm run build` for the production build, and `npm start` to serve that build. With desktop Chrome installed, run `npm run test:language` after the build to check the English interface with WebGPU and WebGL 2. Follow the [deployment and recovery guide](./docs/v0.94.md) to configure HTTPS and persistent storage.

Run `npm run test:service-language` after a standard build to check English cloud projects, backup recovery, and SolidWorks import with a temporary SQLite database and simulated desktop bridge.

## Release status

**v0.97.0 is a release candidate.** The browser acceptance records cover macOS Chrome with WebGPU and WebGL 2. Windows and Linux browser acceptance and testing with native SolidWorks files on licensed Windows installations are tracked separately.

[Release candidate and v1.0 blockers](./docs/v0.97.md) · [Roadmap](./docs/roadmap.md) · [Sample projects and exchange files](./examples/) · [Third-party components](./THIRD_PARTY.md)
