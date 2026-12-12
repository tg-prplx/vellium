# Third-party notices

## Fonts

Vellium bundles Ysabeau Office, Alegreya and JetBrains Mono through Fontsource. The
copyright notices and SIL Open Font License 1.1 are included in
[`public/font-licenses.txt`](public/font-licenses.txt) and shipped with the renderer.

## Inochi2D WebAssembly runtime

Vellium's avatar renderer embeds the official Inochi2D D SDK at commit
`f4b4917a59419e64f2704ac7b806e2bf09bca752` through the BSD-2-Clause
`inochi2d-web` browser runtime.

- Inochi2D SDK: <https://github.com/Inochi2D/inochi2d>
- Browser runtime: <https://github.com/StarCried/inochi2d-web>

Copyright (c) 2026, StarCried

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice,
   this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE AUTHOR AND CONTRIBUTORS "AS IS" AND ANY
EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE AUTHOR OR CONTRIBUTORS BE LIABLE FOR ANY
DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

The runtime also includes BSD-2-Clause, BSL-1.0, and MIT-licensed SDK
dependencies. Exact notices and complete license texts are bundled under
`vendor/inochi2d-runtime/`.

Individual Inochi2D puppet files may contain their own author, attribution, and
usage-rights metadata. Importing a model into Vellium does not replace those
terms.
