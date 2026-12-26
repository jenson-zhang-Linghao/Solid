# Third-party components

The browser build includes React, React DOM, Scheduler and Three.js (MIT), Lucide icons (ISC), Manifold (Apache-2.0), and `replicad-opencascadejs` (LGPL-2.1-only). The deployed demo includes their license texts under `licenses/`, along with the Open CASCADE exception.

## OpenCascade WebAssembly

The STEP worker uses `replicad-opencascadejs` 1.2.1. Its published package identifies the [Replicad build configuration and source](https://github.com/sgenoud/replicad/tree/5e4ad9bb5a35bb9ae0571e91c25fa1897ba0570c/packages/replicad-opencascadejs) and uses [OpenCascade.js v3.1.0](https://github.com/taucad/opencascade.js/tree/43047c07d35aadec1c0434b64aa9d1dbc491fc5c). The toolchain's build inputs, including patches and dependency pins, are in that repository. It pins [OCCT V8_0_1 source](https://github.com/Open-Cascade-SAS/OCCT/tree/b8f597c677811d1f9f4d8a97f5ae2825c0353a42) and supplies the [Open CASCADE exception](https://github.com/taucad/opencascade.js/blob/43047c07d35aadec1c0434b64aa9d1dbc491fc5c/LICENSE.OCCT-Exception).

To rebuild Solid with a compatible custom kernel, build and pack the kernel package using the upstream configuration. Install its tarball into a checkout after `npm ci` with `npm install --no-save --package-lock=false /path/to/replicad-opencascadejs.tgz`. Then run `npm run build -- --mode demo --base=./`.
