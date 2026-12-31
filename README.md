# Trace Ctrl

**Turn a photo of a tool into a true-size outline for a Gridfinity bin, shadow board or foam insert, in your browser.**

Free, with no CAD and no account. Saves SVG and DXF, or opens the outline in Grid Ctrl to make the bin.

**[Open Trace Ctrl](https://woodwerd.github.io/trace-ctrl/)** · [User guide](https://woodwerd.github.io/trace-ctrl/guide.html) · [From photo to Gridfinity bin](https://woodwerd.github.io/photo-to-gridfinity-bin.html)

> An early test version. Check the length and width of an outline against a ruler before you cut or print anything.

## What it does

- **Finds the tool** in a photo and follows its edge. On the photo sheet it goes by the tool's edges, and elsewhere by what isn't the surface's color. There's no trained model.
- **Draws a clean path:** straight lines and smooth arcs through as few points as it can, with a choice of how closely it follows the edge.
- **Makes it true size** from the length you measure, or from a printed photo sheet ([Letter](site/photo-sheet.pdf) or [A4](site/photo-sheet-a4.pdf)) under the tool, with nothing to type.
- **Takes a whole set.** Lay several tools side by side on the photo sheet, and each gets its own outline, all in one file for one bin.
- **Straightens a tilted photo,** using the photo sheet, a sheet of paper or the squares of a cutting mat.
- **Checks itself.** Measure the width too, and it says if the two don't agree.
- **Cleans up the edge.** Add or erase with a brush, smooth out wiggles with Simplify, paint over a rubber band with Ignore, or even out both sides with Symmetry.
- **Saves SVG and DXF** for CAD, a laser or a cutter.
- **Makes a Gridfinity bin.** One button opens the tool in [Grid Ctrl](https://github.com/WOODWERD/grid-ctrl).
- **Keeps your tools** in your own private GitHub repo, each with the place it belongs.
- Light and dark themes. Installs as a web app and works offline.

## How to use it

1. Lay one tool flat on a plain surface, or one or more on the photo sheet with a finger's width between them. Put it on the floor, hold the phone flat at belly height straight above it, and zoom in until it fills the picture.
2. Open the photo. Turn, straighten or crop it if you like, then trace it. None of that changes the size.
3. Touch up the edge if it needs it.
4. Type the length, width and thickness.
5. Name the tool, then save it, download it or make a bin.

Tracing takes a few seconds, and there's nothing more to download.

## Your data

Everything runs on your device, and the photo stays there unless you save it. There are no accounts and no analytics. Nothing is sent to WOODWERD, unless you choose to share an outline in the public library.

If you connect a GitHub repo, Trace Ctrl talks only to GitHub, and only about that repo. It refuses to save to a public one. Each tool gets a folder:

| Path in your repo           | What it is                                                        |
| --------------------------- | ----------------------------------------------------------------- |
| `traces/<tool>/trace.json`  | The name, sizes, home and outline, in mm. Grid Ctrl reads this.   |
| `traces/<tool>/outline.svg` | The outline at true size.                                         |
| `traces/<tool>/outline.dxf` | The same, for CAD.                                                |
| `traces/<tool>/photo.jpg`   | The photo, redrawn so that it carries no location or camera data. |

The token stays in this browser's storage. Give it access to that one repo, with Contents read and write and nothing else. [Making the repo and token](https://woodwerd.github.io/github.html) shows how.

## Run it yourself

There is no build step. Serve the `site/` folder with any static web server:

```bash
python3 -m http.server 8150 --directory site
```

Then open <http://localhost:8150>.

## Repository layout

| Path                           | What                                                             |
| ------------------------------ | ---------------------------------------------------------------- |
| `site/`                        | The whole app. This folder is what GitHub Pages publishes.       |
| `site/core.js`                 | The rules, gathered from the files below. No page code.          |
| `site/finder.js`               | Finds the tool, with `flood.js`, `surface.js` and `raster.js`.   |
| `site/mask.js`, `bridge.js`    | From the finder's answer to an outline, and under a rubber band. |
| `site/fit.js`, `arcs.js`       | Redraws the outline as a few lines and arcs.                     |
| `site/tidy.js`, `symmetry.js`  | Simplify and Symmetry.                                           |
| `site/shape.js`, `geometry.js` | From an outline in a photo to one in mm.                         |
| `site/files.js`                | The files it writes: SVG, DXF and `trace.json`.                  |
| `site/worker.js`               | Runs the finder beside the page, so the page stays quick.        |
| `site/sheet.js`                | Reads the photo sheet, with `sheet-marks.js` and `sheet-fit.js`. |
| `site/app.js`                  | The page: opening photos, buttons, fields and saving.            |
| `site/state.js`                | Everything the page knows, and what follows from it.             |
| `site/screens.js`, `stage.js`  | What the page shows, and the photo you draw on.                  |
| `site/view.js`                 | The photo turned, straightened and cropped on screen.            |
| `site/github.js`               | The only file that talks to GitHub.                              |
| `site/store.js`                | What is kept on this device.                                     |
| `site/vendor/`                 | The marker reader, included so the page needs no other server.   |
| `test/`                        | Tests for the rules, the photo sheet and saving.                 |
| `test/browser/`                | Tests of the page in a real browser, with a stand-in for GitHub. |

## Tests

```bash
npm test
```

That needs Node 20 or later and nothing installed. The browser tests need two installs, once:

```bash
npm install
npx playwright install chromium
npm run test:browser
```

## Known limits

- Several tools in a photo only work on the photo sheet, and tools that touch come out as one. Only the outside edge is traced. Openings inside a tool are filled.
- On the photo sheet, a tool's thickness and the camera's height correct its size by a rule of thumb. Without a height the size isn't corrected, and some photos don't say which lens was used, so the page asks. One scale fits the whole outline, so on a tool that's much thicker at one end the shape is a little off. Both errors shrink the higher up the photo is taken: two crimpers 18 and 25 mm thick read 5 and 8% long from close up, and 2 and 3% from belly height, before correcting.
- Outlines carry no clearance. Add it when you cut the pocket. Grid Ctrl does this for you.
- The photo sheet has been tested on real prints with three pairs of pliers and crimpers, up to two in a photo. Larger sets and screwdrivers have only been tested on made-up photos, so check those with a ruler. A tool with a sharp-edged shadow, or light parts as pale as the paper, can still trace a little off.
- Without the photo sheet, the tool has to stand out from the surface by color. A black or gray tool on a dark gray bench traces badly, and on a cluttered one it can pick the wrong thing.
- A dark tool beside its own hard shadow can trace a millimeter or two off. Soft, even light helps, and so does the brush.

## Contributing

Ideas and problems are welcome in [Issues](https://github.com/WOODWERD/trace-ctrl/issues). If you change the code, run `npm run format` and both sets of tests. When you change the version, change it in `CHANGELOG.md`, `site/files.js`, `site/sw.js` and both pages. A test checks that they agree.

To share an outline with everyone, choose Share when you save. It opens [Tool Profiles](https://woodwerd.github.io/tool-profiles/), a public library.

## Credits and license

© 2026 WOODWERD LLC.

- **Code:** [GNU AGPL 3.0](LICENSE) only. Use it for anything, including business. If you share a changed version, or run one as a website, you must offer its source code under the same license.
- **Other people's parts** keep their own licenses. All of them are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- **Outlines shared with the community** are under [CC BY-SA 4.0](LICENSES/CC-BY-SA-4.0.txt): use and improve them with credit, and keep the versions you share just as open.

The outlines you make are yours, and stay private unless you share them. These licenses don't cover them. They don't cover the WOODWERD mark either.

Trace Ctrl is an independent project, not affiliated with or endorsed by any toolmaker. [Gridfinity](https://gridfinity.xyz/) is an open system by Zack Freedman.
