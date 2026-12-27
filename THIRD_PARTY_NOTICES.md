# Third-party parts

Trace Ctrl's own code is under AGPL-3.0-only (see `LICENSE`). The parts below keep their own terms.

- **js-aruco2 2.0.0** (`site/vendor/js-aruco2.js`), which finds the photo sheet's marks. MIT, with changes noted in the file, in `site/vendor/LICENSE-js-aruco2.txt`. That file is the library's full license list. Its LGPL part covers AForge.NET, used only by the pose code, which isn't included here.
- **AprilTag 36h11** marks, on the photo sheet. BSD 2-Clause, in `site/vendor/LICENSE-AprilTag.txt`.
- **Inter** and **JetBrains Mono** (`site/fonts/`). SIL Open Font License, beside the fonts.

The code that finds the tool and draws its outline is WOODWERD's own. It uses no trained model.
